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
        { success: false, error: "Kyçu si klient për të menaxhuar Favoritet." },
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
          { success: false, error: "Vetëm klientët mund të menaxhojnë Favoritet." },
          403,
        ),
      };
    }

    return { userId: user.id, response: null };
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit për Favoritet:", error);
    return {
      userId: null,
      response: jsonResponse(
        { success: false, error: "Sesioni nuk mund të verifikohej." },
        500,
      ),
    };
  }
}

function parseDishId(body: unknown): string | null {
  if (
    !isRecord(body) ||
    Object.keys(body).length !== 1 ||
    typeof body.dishId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      body.dishId,
    )
  ) {
    return null;
  }

  return body.dishId;
}

async function readDishId(request: NextRequest): Promise<string | null> {
  try {
    return parseDishId(await request.json());
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const authorization = await authorizeClient(request);
  if (authorization.response) {
    return authorization.response;
  }

  try {
    const favorites = await executeQuery<{ dish_id: string }>(
      `SELECT dish_id::text AS dish_id
       FROM client_favorite_dishes
       WHERE user_id = $1::uuid
       ORDER BY created_at DESC, dish_id`,
      [authorization.userId],
    );

    return jsonResponse(
      { success: true, favorites: favorites.map((favorite) => favorite.dish_id) },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë leximit të Favoriteteve:", error);
    return jsonResponse(
      { success: false, error: "Favoritet nuk mund të ngarkoheshin." },
      500,
    );
  }
}

export async function POST(request: NextRequest) {
  const authorization = await authorizeClient(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("favorites:client:minute", authorization.userId, 60, 60),
    rateLimitRule("favorites:client:10min", authorization.userId, 300, 600),
    rateLimitRule("favorites:ip:minute", ip, 300, 60),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const dishId = await readDishId(request);
  if (!dishId) {
    return jsonResponse(
      { success: false, error: "Identifikuesi i ushqimit është i pavlefshëm." },
      400,
    );
  }

  try {
    const savedFavorites = await executeQuery<{ dish_id: string }>(
      `INSERT INTO client_favorite_dishes (user_id, dish_id)
       SELECT $1::uuid, dishes.id
       FROM dishes
       WHERE dishes.id = $2::uuid
       ON CONFLICT (user_id, dish_id) DO NOTHING
       RETURNING dish_id::text AS dish_id`,
      [authorization.userId, dishId],
    );

    if (!savedFavorites[0]) {
      const dishes = await executeQuery<{ exists: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM dishes WHERE id = $1::uuid) AS exists",
        [dishId],
      );
      if (!dishes[0]?.exists) {
        return jsonResponse(
          { success: false, error: "Ushqimi nuk u gjet." },
          404,
        );
      }
    }

    return jsonResponse({ success: true, favorite: true }, 200);
  } catch (error) {
    console.error("Gabim gjatë ruajtjes së ushqimit të preferuar:", error);
    return jsonResponse(
      { success: false, error: "Ushqimi nuk mund të ruhej te Favoritet." },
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
    rateLimitRule("favorites:client:minute", authorization.userId, 60, 60),
    rateLimitRule("favorites:client:10min", authorization.userId, 300, 600),
    rateLimitRule("favorites:ip:minute", ip, 300, 60),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const dishId = await readDishId(request);
  if (!dishId) {
    return jsonResponse(
      { success: false, error: "Identifikuesi i ushqimit është i pavlefshëm." },
      400,
    );
  }

  try {
    await executeQuery(
      `DELETE FROM client_favorite_dishes
       WHERE user_id = $1::uuid AND dish_id = $2::uuid`,
      [authorization.userId, dishId],
    );

    return jsonResponse({ success: true, favorite: false }, 200);
  } catch (error) {
    console.error("Gabim gjatë heqjes së ushqimit nga Favoritet:", error);
    return jsonResponse(
      { success: false, error: "Ushqimi nuk mund të hiqej nga Favoritet." },
      500,
    );
  }
}
