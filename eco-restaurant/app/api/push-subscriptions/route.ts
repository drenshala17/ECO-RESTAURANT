import { NextResponse, type NextRequest } from "next/server";
import { executeQuery } from "@/lib/db";
import {
  findAndRenewClientSession,
  getSessionToken,
} from "@/lib/client-session";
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

function isValidPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4096) {
    return false;
  }

  try {
    const endpoint = new URL(value);
    const host = endpoint.hostname.toLowerCase();
    const allowedHost =
      host === "fcm.googleapis.com" ||
      host === "updates.push.services.mozilla.com" ||
      host === "push.services.mozilla.com" ||
      host === "web.push.apple.com" ||
      host.endsWith(".notify.windows.com");

    return (
      endpoint.protocol === "https:" &&
      endpoint.port === "" &&
      endpoint.username === "" &&
      endpoint.password === "" &&
      allowedHost
    );
  } catch {
    return false;
  }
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
          { success: false, error: "Vetëm klientët mund të menaxhojnë njoftimet." },
          403,
        ),
      };
    }

    return { userId: user.id, response: null };
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit për njoftimet:", error);
    return {
      userId: null,
      response: jsonResponse(
        { success: false, error: "Sesioni nuk mund të verifikohej." },
        500,
      ),
    };
  }
}

export async function POST(request: NextRequest) {
  const authorization = await authorizeClient(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("push-subscriptions:client:minute", authorization.userId, 20, 60),
    rateLimitRule("push-subscriptions:client:hour", authorization.userId, 100, 3600),
    rateLimitRule("push-subscriptions:ip:minute", ip, 300, 60),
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
    !Object.hasOwn(body, "endpoint") ||
    !Object.hasOwn(body, "keys") ||
    Object.keys(body).some(
      (key) => !["endpoint", "expirationTime", "keys"].includes(key),
    ) ||
    !isValidPushEndpoint(body.endpoint) ||
    !isRecord(body.keys) ||
    Object.keys(body.keys).length !== 2 ||
    typeof body.keys.p256dh !== "string" ||
    !/^[A-Za-z0-9_-]{16,512}$/.test(body.keys.p256dh) ||
    typeof body.keys.auth !== "string" ||
    !/^[A-Za-z0-9_-]{16,512}$/.test(body.keys.auth) ||
    (Object.hasOwn(body, "expirationTime") &&
      body.expirationTime !== null &&
      (typeof body.expirationTime !== "number" ||
        !Number.isFinite(body.expirationTime)))
  ) {
    return jsonResponse(
      { success: false, error: "Të dhënat e abonimit janë të pavlefshme." },
      400,
    );
  }

  try {
    const savedSubscriptions = await executeQuery<{ user_id: string }>(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES ($1::uuid, $2, $3, $4)
       ON CONFLICT (endpoint) DO UPDATE
       SET p256dh = EXCLUDED.p256dh,
           auth = EXCLUDED.auth,
           updated_at = NOW()
       WHERE push_subscriptions.user_id = EXCLUDED.user_id
       RETURNING user_id::text AS user_id`,
      [
        authorization.userId,
        body.endpoint,
        body.keys.p256dh,
        body.keys.auth,
      ],
    );

    if (!savedSubscriptions[0]) {
      return jsonResponse(
        {
          success: false,
          error: "Ky endpoint abonimi është i regjistruar për një përdorues tjetër.",
        },
        409,
      );
    }

    return jsonResponse({ success: true }, 200);
  } catch (error) {
    console.error("Gabim gjatë ruajtjes së abonimit të njoftimeve:", error);
    return jsonResponse(
      { success: false, error: "Abonimi i njoftimeve nuk mund të ruhej." },
      500,
    );
  }
}

export async function DELETE(request: NextRequest) {
  const authorization = await authorizeClient(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("push-subscriptions:client:minute", authorization.userId, 20, 60),
    rateLimitRule("push-subscriptions:client:hour", authorization.userId, 100, 3600),
    rateLimitRule("push-subscriptions:ip:minute", ip, 300, 60),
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
    !Object.hasOwn(body, "endpoint") ||
    !isValidPushEndpoint(body.endpoint)
  ) {
    return jsonResponse(
      { success: false, error: "Adresa e abonimit është e pavlefshme." },
      400,
    );
  }

  try {
    await executeQuery(
      `DELETE FROM push_subscriptions
       WHERE endpoint = $1 AND user_id = $2::uuid`,
      [body.endpoint, authorization.userId],
    );

    return jsonResponse({ success: true }, 200);
  } catch (error) {
    console.error("Gabim gjatë fshirjes së abonimit të njoftimeve:", error);
    return jsonResponse(
      { success: false, error: "Abonimi i njoftimeve nuk mund të fshihej." },
      500,
    );
  }
}
