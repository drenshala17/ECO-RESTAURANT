import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import * as oidc from "openid-client";
import type { NextRequest, NextResponse } from "next/server";

export const GOOGLE_OAUTH_COOKIE_NAME = "eco_google_oauth";
export const GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS = 10 * 60;

export type GoogleOAuthIntent = "login" | "link";

export type GoogleOAuthTransaction = {
  state: string;
  nonce: string;
  codeVerifier: string;
  intent: GoogleOAuthIntent;
  dishId: string | null;
  expiresAt: number;
};

let configurationPromise: Promise<oidc.Configuration> | undefined;

function getGoogleCredentials() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_CLIENT_ID dhe GOOGLE_CLIENT_SECRET duhen konfiguruar.");
  }

  return { clientId, clientSecret };
}

export async function getGoogleConfiguration(): Promise<oidc.Configuration> {
  const { clientId, clientSecret } = getGoogleCredentials();

  if (!configurationPromise) {
    const pending = oidc.discovery(
      new URL("https://accounts.google.com"),
      clientId,
      clientSecret,
    );
    configurationPromise = pending;
    pending.catch(() => {
      if (configurationPromise === pending) {
        configurationPromise = undefined;
      }
    });
  }

  return configurationPromise;
}

export function getGoogleRedirectUri(): string {
  return new URL("/api/auth/google/callback", getAppBaseUrl()).toString();
}

export function getGoogleAppOrigin(): string {
  return getAppBaseUrl().origin;
}

export function getGoogleReturnUrl(
  dishId: string | null,
  result: string,
): URL {
  const url = new URL("/", getAppBaseUrl());

  if (dishId) {
    url.searchParams.set("dish", dishId);
  }

  url.searchParams.set("google_oauth", result);
  return url;
}

export function isValidDishId(value: string | null): boolean {
  return value === null || /^[a-z0-9-]{1,100}$/.test(value);
}

export async function createGoogleAuthorizationRequest(
  intent: GoogleOAuthIntent,
  dishId: string | null,
): Promise<{ authorizationUrl: URL; transaction: GoogleOAuthTransaction }> {
  const configuration = await getGoogleConfiguration();
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
  const transaction: GoogleOAuthTransaction = {
    state: oidc.randomState(),
    nonce: oidc.randomNonce(),
    codeVerifier,
    intent,
    dishId,
    expiresAt: Date.now() + GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS * 1000,
  };

  const authorizationUrl = oidc.buildAuthorizationUrl(configuration, {
    redirect_uri: getGoogleRedirectUri(),
    scope: "openid email profile",
    response_type: "code",
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    state: transaction.state,
    nonce: transaction.nonce,
  });

  return { authorizationUrl, transaction };
}

export async function exchangeGoogleAuthorizationCode(
  callbackUrl: URL,
  transaction: GoogleOAuthTransaction,
) {
  return oidc.authorizationCodeGrant(
    await getGoogleConfiguration(),
    new URL(callbackUrl.href),
    {
      pkceCodeVerifier: transaction.codeVerifier,
      expectedState: transaction.state,
      expectedNonce: transaction.nonce,
      idTokenExpected: true,
    },
  );
}

export function setGoogleOAuthCookie(
  response: NextResponse,
  transaction: GoogleOAuthTransaction,
): void {
  response.cookies.set(
    GOOGLE_OAUTH_COOKIE_NAME,
    encryptTransaction(transaction),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS,
    },
  );
}

export function clearGoogleOAuthCookie(response: NextResponse): void {
  response.cookies.set(GOOGLE_OAUTH_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });
}

export function readGoogleOAuthTransaction(
  request: NextRequest,
): GoogleOAuthTransaction | null {
  const cookie = request.cookies.get(GOOGLE_OAUTH_COOKIE_NAME)?.value;
  if (!cookie) {
    return null;
  }

  try {
    const transaction = decryptTransaction(cookie);
    if (
      !transaction ||
      transaction.expiresAt <= Date.now() ||
      transaction.expiresAt >
        Date.now() + (GOOGLE_OAUTH_COOKIE_MAX_AGE_SECONDS + 30) * 1000
    ) {
      return null;
    }

    return transaction;
  } catch {
    return null;
  }
}

function getAppBaseUrl(): URL {
  const configuredUrl =
    process.env.APP_BASE_URL ??
    (process.env.NODE_ENV === "production"
      ? ""
      : "http://localhost:3000");

  if (!configuredUrl) {
    throw new Error("APP_BASE_URL duhet konfiguruar në production.");
  }

  const url = new URL(configuredUrl);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    (process.env.NODE_ENV === "production" && url.protocol !== "https:")
  ) {
    throw new Error("APP_BASE_URL nuk është URL e vlefshme për autentifikim.");
  }

  return new URL(url.origin);
}

function deriveCookieKey(): Buffer {
  const { clientSecret } = getGoogleCredentials();
  return createHash("sha256")
    .update("eco-restaurant:google-oauth-transaction:v1\0")
    .update(clientSecret)
    .digest();
}

function encryptTransaction(transaction: GoogleOAuthTransaction): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveCookieKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(transaction), "utf8"),
    cipher.final(),
  ]);

  return [
    iv.toString("base64url"),
    encrypted.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
  ].join(".");
}

function decryptTransaction(
  value: string,
): GoogleOAuthTransaction | null {
  const [ivValue, encryptedValue, authTagValue, extra] = value.split(".");
  if (!ivValue || !encryptedValue || !authTagValue || extra !== undefined) {
    return null;
  }

  const iv = Buffer.from(ivValue, "base64url");
  const encrypted = Buffer.from(encryptedValue, "base64url");
  const authTag = Buffer.from(authTagValue, "base64url");
  if (iv.length !== 12 || authTag.length !== 16) {
    return null;
  }

  const decipher = createDecipheriv("aes-256-gcm", deriveCookieKey(), iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString("utf8");
  const valueObject: unknown = JSON.parse(decrypted);

  if (!isRecord(valueObject)) {
    return null;
  }

  const record = valueObject;
  if (
    typeof record.state !== "string" ||
    typeof record.nonce !== "string" ||
    typeof record.codeVerifier !== "string" ||
    (record.intent !== "login" && record.intent !== "link") ||
    (record.dishId !== null &&
      (typeof record.dishId !== "string" ||
        !isValidDishId(record.dishId))) ||
    typeof record.expiresAt !== "number" ||
    !/^[A-Za-z0-9_-]{20,256}$/.test(record.state) ||
    !/^[A-Za-z0-9_-]{20,256}$/.test(record.nonce) ||
    !/^[A-Za-z0-9_-]{43,128}$/.test(record.codeVerifier)
  ) {
    return null;
  }

  return {
    state: record.state,
    nonce: record.nonce,
    codeVerifier: record.codeVerifier,
    intent: record.intent,
    dishId: record.dishId,
    expiresAt: record.expiresAt,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
