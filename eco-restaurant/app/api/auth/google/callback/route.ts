import { NextRequest, NextResponse } from "next/server";
import { executeQuery } from "@/lib/db";
import {
  clearGoogleOAuthCookie,
  exchangeGoogleAuthorizationCode,
  getGoogleReturnUrl,
  readGoogleOAuthTransaction,
} from "@/lib/google-oauth";
import {
  createClientSession,
  findAndRenewClientSession,
  getSessionToken,
  setSessionCookie,
  type ClientSessionUser,
} from "@/lib/client-session";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type GoogleAccountUser = Omit<ClientSessionUser, "role"> & {
  role: string;
  is_active: boolean;
};

type DatabaseUserId = {
  id: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    isRecord(error) &&
    "code" in error &&
    error.code === "23505"
  );
}

function normalizeName(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const name = value.trim().slice(0, 100);
  return name || fallback;
}

function getGoogleNames(claims: Record<string, unknown>) {
  const fullName =
    typeof claims.name === "string" ? claims.name.trim() : "";
  const nameParts = fullName ? fullName.split(/\s+/) : [];
  const firstName = normalizeName(
    claims.given_name ?? nameParts[0],
    "Google",
  );
  const lastName = normalizeName(
    claims.family_name ?? nameParts.slice(1).join(" "),
    "User",
  );

  return { firstName, lastName };
}

async function findGoogleAccount(
  subject: string,
): Promise<GoogleAccountUser | null> {
  const rows = await executeQuery<GoogleAccountUser>(
    `SELECT u.id, u.first_name, u.last_name, u.email,
            u.role::text AS role, u.is_active
     FROM oauth_accounts AS account
     JOIN users AS u ON u.id = account.user_id
     WHERE account.provider = 'google'
       AND account.provider_subject = $1
     LIMIT 1`,
    [subject],
  );

  return rows[0] ?? null;
}

async function findUserByEmail(email: string): Promise<DatabaseUserId | null> {
  const rows = await executeQuery<DatabaseUserId>(
    "SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1",
    [email],
  );

  return rows[0] ?? null;
}

async function createGoogleUser(
  email: string,
  firstName: string,
  lastName: string,
  subject: string,
): Promise<GoogleAccountUser> {
  const rows = await executeQuery<GoogleAccountUser>(
    `WITH new_user AS (
       INSERT INTO users (first_name, last_name, email, password_hash, role)
       VALUES ($1, $2, $3, NULL, 'client')
       RETURNING id, first_name, last_name, email, role, is_active
     ),
     new_account AS (
       INSERT INTO oauth_accounts (user_id, provider, provider_subject)
       SELECT id, 'google', $4 FROM new_user
       RETURNING user_id
     )
     SELECT new_user.id, new_user.first_name, new_user.last_name,
            new_user.email, new_user.role::text AS role, new_user.is_active
     FROM new_account
     JOIN new_user ON new_user.id = new_account.user_id`,
    [firstName, lastName, email, subject],
  );

  const user = rows[0];
  if (!user) {
    throw new Error("Përdoruesi Google nuk u krijua.");
  }

  return user;
}

async function linkGoogleAccount(
  user: ClientSessionUser,
  email: string | null,
  subject: string,
): Promise<"linked" | "email_conflict" | "conflict"> {
  const existingAccount = await findGoogleAccount(subject);
  if (existingAccount) {
    return existingAccount.id === user.id ? "linked" : "conflict";
  }

  if (email) {
    const emailOwner = await findUserByEmail(email);
    if (emailOwner && emailOwner.id !== user.id) {
      return "email_conflict";
    }
  }

  const linkedRows = await executeQuery<{ user_id: string }>(
    `INSERT INTO oauth_accounts (user_id, provider, provider_subject)
     VALUES ($1, 'google', $2)
     ON CONFLICT DO NOTHING
     RETURNING user_id`,
    [user.id, subject],
  );

  if (linkedRows[0]?.user_id === user.id) {
    return "linked";
  }

  const accountAfterConflict = await findGoogleAccount(subject);
  if (accountAfterConflict) {
    return accountAfterConflict.id === user.id ? "linked" : "conflict";
  }

  return "conflict";
}

function redirectWithResult(
  dishId: string | null,
  result: string,
  sessionToken?: string,
): NextResponse {
  const response = NextResponse.redirect(getGoogleReturnUrl(dishId, result), 302);
  response.headers.set("Cache-Control", "no-store");
  clearGoogleOAuthCookie(response);

  if (sessionToken) {
    setSessionCookie(response, sessionToken);
  }

  return response;
}

export async function GET(request: NextRequest) {
  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("google-oauth-callback:ip:minute", ip, 30, 60),
    rateLimitRule("google-oauth-callback:ip:hour", ip, 300, 3600),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const transaction = readGoogleOAuthTransaction(request);
  if (!transaction) {
    try {
      return redirectWithResult(null, "failed");
    } catch (error) {
      console.error("Sesioni i përkohshëm Google OAuth mungon ose është i pavlefshëm:", error);
      return NextResponse.json(
        { error: "Kërkesa e kyçjes me Google ka skaduar. Provojeni përsëri." },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  const responseState = request.nextUrl.searchParams.get("state");
  if (!responseState || responseState !== transaction.state) {
    return redirectWithResult(transaction.dishId, "failed");
  }

  if (request.nextUrl.searchParams.has("error")) {
    return redirectWithResult(transaction.dishId, "cancelled");
  }

  try {
    const tokens = await exchangeGoogleAuthorizationCode(
      request.nextUrl,
      transaction,
    );
    const claimsValue: unknown = tokens.claims();

    if (!isRecord(claimsValue) || typeof claimsValue.sub !== "string") {
      return redirectWithResult(transaction.dishId, "failed");
    }

    const subject = claimsValue.sub;
    const email =
      typeof claimsValue.email === "string"
        ? claimsValue.email.trim().toLowerCase()
        : null;
    const emailVerified =
      claimsValue.email_verified === true &&
      email !== null &&
      email.length <= 255 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

    if (transaction.intent === "link") {
      const existingSessionToken = getSessionToken(request);
      const currentUser = existingSessionToken
        ? await findAndRenewClientSession(existingSessionToken)
        : null;

      if (!existingSessionToken || !currentUser) {
        return redirectWithResult(transaction.dishId, "link_required");
      }

      const linkResult = await linkGoogleAccount(
        currentUser,
        emailVerified ? email : null,
        subject,
      );
      return redirectWithResult(
        transaction.dishId,
        linkResult,
        existingSessionToken,
      );
    }

    const linkedUser = await findGoogleAccount(subject);
    if (linkedUser) {
      if (
        !linkedUser.is_active ||
        (linkedUser.role !== "client" && linkedUser.role !== "owner")
      ) {
        return redirectWithResult(transaction.dishId, "failed");
      }

      const sessionToken = await createClientSession(linkedUser.id);
      return redirectWithResult(
        transaction.dishId,
        "success",
        sessionToken,
      );
    }

    if (!emailVerified || !email) {
      return redirectWithResult(transaction.dishId, "failed");
    }

    if (await findUserByEmail(email)) {
      return redirectWithResult(transaction.dishId, "account_exists");
    }

    const { firstName, lastName } = getGoogleNames(claimsValue);
    let user: GoogleAccountUser;
    try {
      user = await createGoogleUser(email, firstName, lastName, subject);
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }

      const concurrentAccount = await findGoogleAccount(subject);
      if (concurrentAccount) {
        if (
          !concurrentAccount.is_active ||
          (concurrentAccount.role !== "client" &&
            concurrentAccount.role !== "owner")
        ) {
          return redirectWithResult(transaction.dishId, "failed");
        }

        user = concurrentAccount;
      } else if (await findUserByEmail(email)) {
        return redirectWithResult(transaction.dishId, "account_exists");
      } else {
        throw error;
      }
    }

    if (!user.is_active || (user.role !== "client" && user.role !== "owner")) {
      return redirectWithResult(transaction.dishId, "failed");
    }

    const sessionToken = await createClientSession(user.id);
    return redirectWithResult(
      transaction.dishId,
      "success",
      sessionToken,
    );
  } catch (error) {
    console.error("Gabim gjatë përfundimit të kyçjes me Google:", error);

    try {
      return redirectWithResult(transaction.dishId, "failed");
    } catch (redirectError) {
      console.error("Nuk u krijua ridrejtimi pas gabimit të Google OAuth:", redirectError);
      return NextResponse.json(
        { error: "Kyçja me Google nuk mund të përfundonte." },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }
  }
}
