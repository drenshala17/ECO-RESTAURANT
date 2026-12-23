import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { executeQuery } from "@/lib/db";

export const SESSION_COOKIE_NAME = "eco_restaurant_session";
export const STAFF_SESSION_COOKIE_NAME = "eco_restaurant_staff_session";
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export type ClientSessionUser = {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  role: "client" | "owner";
  delivery_address?: string | null;
};

export type StaffRole = "chef" | "owner";

export type StaffSessionUser = Omit<ClientSessionUser, "role"> & {
  role: StaffRole;
  display_name: string;
};

type DatabaseUserRole = ClientSessionUser["role"] | "chef";
type LoginUserRow = Omit<ClientSessionUser, "role"> & {
  password_hash: string | null;
  is_active: boolean;
  role: DatabaseUserRole;
};

function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function getSessionToken(request: NextRequest): string | null {
  return getTokenFromCookie(request, SESSION_COOKIE_NAME);
}

function getTokenFromCookie(
  request: NextRequest,
  cookieName: string,
): string | null {
  const token = request.cookies.get(cookieName)?.value;
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function getStaffSessionToken(request: NextRequest): string | null {
  return getTokenFromCookie(request, STAFF_SESSION_COOKIE_NAME);
}

export async function findLoginUser(email: string): Promise<LoginUserRow | null> {
  const rows = await executeQuery<LoginUserRow>(
    `SELECT id, first_name, last_name, email, password_hash,
            delivery_address,
            role::text AS role, is_active
     FROM users
     WHERE LOWER(email) = $1
     LIMIT 1`,
    [email],
  );

  return rows[0] ?? null;
}

async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");

  await executeQuery(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, NOW() + INTERVAL '30 days')`,
    [userId, hashSessionToken(token)],
  );

  return token;
}

export async function createClientSession(userId: string): Promise<string> {
  return createSession(userId);
}

export async function createStaffSession(userId: string): Promise<string> {
  return createSession(userId);
}

export async function findAndRenewClientSession(
  token: string,
): Promise<ClientSessionUser | null> {
  const rows = await executeQuery<ClientSessionUser>(
    `WITH active_session AS (
       UPDATE sessions AS s
       SET last_used_at = NOW(),
           expires_at = NOW() + INTERVAL '30 days'
       FROM users AS u
       WHERE s.user_id = u.id
         AND s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > NOW()
         AND u.is_active = TRUE
         AND u.role IN ('client', 'owner')
       RETURNING s.user_id
     )
     SELECT u.id, u.first_name, u.last_name, u.email,
            u.role::text AS role, u.delivery_address
     FROM active_session AS active
     JOIN users AS u ON u.id = active.user_id`,
    [hashSessionToken(token)],
  );

  return rows[0] ?? null;
}

export async function findActiveStaffProfile(
  userId: string,
): Promise<{ display_name: string } | null> {
  const rows = await executeQuery<{ display_name: string }>(
    `SELECT display_name
     FROM staff_profiles
     WHERE user_id = $1 AND is_active = TRUE
     LIMIT 1`,
    [userId],
  );

  return rows[0] ?? null;
}

export async function findAndRenewStaffSession(
  token: string,
): Promise<StaffSessionUser | null> {
  const rows = await executeQuery<StaffSessionUser>(
    `WITH active_session AS (
       UPDATE sessions AS s
       SET last_used_at = NOW(),
           expires_at = NOW() + INTERVAL '30 days'
       FROM users AS u
       JOIN staff_profiles AS staff ON staff.user_id = u.id
       WHERE s.user_id = u.id
         AND s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > NOW()
         AND u.is_active = TRUE
         AND u.role IN ('chef', 'owner')
         AND staff.is_active = TRUE
       RETURNING s.user_id
     )
     SELECT u.id, u.first_name, u.last_name, u.email,
            u.role::text AS role, staff.display_name
     FROM active_session AS active
     JOIN users AS u ON u.id = active.user_id
     JOIN staff_profiles AS staff
       ON staff.user_id = u.id AND staff.is_active = TRUE`,
    [hashSessionToken(token)],
  );

  return rows[0] ?? null;
}

export async function getStaffSession(
  request: NextRequest,
  allowedRoles: readonly StaffRole[] = ["chef", "owner"],
): Promise<StaffSessionUser | null> {
  const token = getStaffSessionToken(request);
  const staff = token ? await findAndRenewStaffSession(token) : null;

  return staff && allowedRoles.includes(staff.role) ? staff : null;
}

export async function hasGoogleAccountLink(userId: string): Promise<boolean> {
  const rows = await executeQuery<{ linked: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM oauth_accounts
       WHERE user_id = $1 AND provider = 'google'
     ) AS linked`,
    [userId],
  );
  const row = rows[0];

  if (!row) {
    throw new Error("Statusi i lidhjes Google nuk u kthye nga databaza.");
  }

  return row.linked;
}

export async function revokeSession(token: string): Promise<void> {
  await executeQuery(
    `UPDATE sessions
     SET revoked_at = NOW()
     WHERE token_hash = $1 AND revoked_at IS NULL`,
    [hashSessionToken(token)],
  );
}

export async function revokeClientSession(token: string): Promise<void> {
  return revokeSession(token);
}

export function setSessionCookie(response: NextResponse, token: string): void {
  setAuthCookie(response, SESSION_COOKIE_NAME, token);
}

export function setStaffSessionCookie(
  response: NextResponse,
  token: string,
): void {
  setAuthCookie(response, STAFF_SESSION_COOKIE_NAME, token);
}

function setAuthCookie(
  response: NextResponse,
  cookieName: string,
  token: string,
): void {
  response.cookies.set(cookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  clearAuthCookie(response, SESSION_COOKIE_NAME);
}

export function clearStaffSessionCookie(response: NextResponse): void {
  clearAuthCookie(response, STAFF_SESSION_COOKIE_NAME);
}

function clearAuthCookie(
  response: NextResponse,
  cookieName: string,
): void {
  response.cookies.set(cookieName, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
}
