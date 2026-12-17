import { NextResponse, type NextRequest } from "next/server";
import { getStaffSession } from "@/lib/client-session";
import { executeQuery } from "@/lib/db";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type DeliverySettingRow = {
  delivery_enabled: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function authorizeOwner(request: NextRequest) {
  try {
    const owner = await getStaffSession(request, ["owner"]);
    if (!owner) {
      return {
        owner: null,
        response: jsonResponse(
          { success: false, error: "Duhet të kyçeni si pronar." },
          401,
        ),
      };
    }

    return { owner, response: null };
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit të pronarit:", error);
    return {
      owner: null,
      response: jsonResponse(
        { success: false, error: "Sesioni nuk mund të verifikohej." },
        500,
      ),
    };
  }
}

export async function GET(request: NextRequest) {
  const authorization = await authorizeOwner(request);
  if (authorization.response) {
    return authorization.response;
  }

  try {
    const settings = await executeQuery<DeliverySettingRow>(
      "SELECT delivery_enabled FROM restaurant_settings WHERE id = 1",
    );
    const setting = settings[0];

    if (!setting) {
      throw new Error("Konfigurimi global i Delivery nuk u gjet.");
    }

    return jsonResponse(
      { success: true, deliveryEnabled: setting.delivery_enabled },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë leximit të konfigurimit të Delivery:", error);
    return jsonResponse(
      { success: false, error: "Konfigurimi i Delivery nuk mund të lexohej." },
      500,
    );
  }
}

export async function PATCH(request: NextRequest) {
  const authorization = await authorizeOwner(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("owner-delivery:owner:minute", authorization.owner.id, 10, 60),
    rateLimitRule("owner-delivery:owner:hour", authorization.owner.id, 30, 3600),
    rateLimitRule("owner-delivery:ip:minute", ip, 300, 60),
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
    !Object.hasOwn(body, "deliveryEnabled") ||
    typeof body.deliveryEnabled !== "boolean"
  ) {
    return jsonResponse(
      { success: false, error: "Gjendja e Delivery duhet të jetë true ose false." },
      400,
    );
  }

  try {
    const settings = await executeQuery<DeliverySettingRow>(
      `UPDATE restaurant_settings
       SET delivery_enabled = $1, updated_at = NOW()
       WHERE id = 1
       RETURNING delivery_enabled`,
      [body.deliveryEnabled],
    );
    const setting = settings[0];

    if (!setting) {
      throw new Error("Konfigurimi global i Delivery nuk u gjet.");
    }

    return jsonResponse(
      { success: true, deliveryEnabled: setting.delivery_enabled },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë përditësimit të konfigurimit të Delivery:", error);
    return jsonResponse(
      { success: false, error: "Konfigurimi i Delivery nuk mund të ruhej." },
      500,
    );
  }
}
