import { NextResponse, type NextRequest } from "next/server";
import { findAndRenewClientSession, getSessionToken } from "@/lib/client-session";
import { executeQuery } from "@/lib/db";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type Authorization =
  | { userId: string; response: null }
  | { userId: null; response: NextResponse };

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function authorizeClient(request: NextRequest): Promise<Authorization> {
  const token = getSessionToken(request);
  if (!token) {
    return {
      userId: null,
      response: jsonResponse(
        { success: false, error: "Duhet të kyçeni si klient." },
        401,
      ),
    };
  }

  try {
    const user = await findAndRenewClientSession(token);
    if (!user) {
      return {
        userId: null,
        response: jsonResponse(
          { success: false, error: "Sesioni është i pavlefshëm ose ka skaduar." },
          401,
        ),
      };
    }

    if (user.role !== "client") {
      return {
        userId: null,
        response: jsonResponse(
          { success: false, error: "Vetëm klientët mund të ruajnë preferencat." },
          403,
        ),
      };
    }

    return { userId: user.id, response: null };
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit për preferencat:", error);
    return {
      userId: null,
      response: jsonResponse(
        { success: false, error: "Sesioni nuk mund të verifikohej." },
        500,
      ),
    };
  }
}

export async function GET(request: NextRequest) {
  const authorization = await authorizeClient(request);
  if (authorization.response) {
    return authorization.response;
  }

  try {
    const preferences = await executeQuery<{ push_enabled: boolean }>(
      `SELECT push_enabled
       FROM client_notification_preferences
       WHERE user_id = $1::uuid
       LIMIT 1`,
      [authorization.userId],
    );

    return jsonResponse(
      { success: true, preference: preferences[0]?.push_enabled ?? null },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë leximit të preferencës së njoftimeve:", error);
    return jsonResponse(
      { success: false, error: "Preferenca e njoftimeve nuk mund të lexohej." },
      500,
    );
  }
}

export async function PUT(request: NextRequest) {
  const authorization = await authorizeClient(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("notification-preference:client:minute", authorization.userId, 10, 60),
    rateLimitRule("notification-preference:client:hour", authorization.userId, 60, 3600),
    rateLimitRule("notification-preference:ip:minute", ip, 300, 60),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { success: false, error: "Kërkesa duhet të përmbajë JSON të vlefshëm." },
      400,
    );
  }

  if (
    !isRecord(body) ||
    Object.keys(body).length !== 1 ||
    typeof body.enabled !== "boolean"
  ) {
    return jsonResponse(
      { success: false, error: "Zgjedhja e njoftimeve është e pavlefshme." },
      400,
    );
  }

  try {
    await executeQuery(
      `INSERT INTO client_notification_preferences (user_id, push_enabled)
       VALUES ($1::uuid, $2)
       ON CONFLICT (user_id) DO UPDATE
       SET push_enabled = EXCLUDED.push_enabled,
           updated_at = NOW()`,
      [authorization.userId, body.enabled],
    );

    return jsonResponse({ success: true, preference: body.enabled }, 200);
  } catch (error) {
    console.error("Gabim gjatë ruajtjes së preferencës së njoftimeve:", error);
    return jsonResponse(
      { success: false, error: "Preferenca e njoftimeve nuk mund të ruhej." },
      500,
    );
  }
}
