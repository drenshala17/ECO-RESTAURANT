import { NextResponse, type NextRequest } from "next/server";
import { getStaffSession, type StaffSessionUser } from "@/lib/client-session";
import { executeQuery } from "@/lib/db";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type OwnerMenuCategory = {
  id: string;
  name: string;
};

type OwnerMenuDish = {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description: string | null;
  price: string | null;
  imageUrl: string | null;
  isActive: boolean;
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

async function authorizeOwner(
  request: NextRequest,
): Promise<
  | { owner: StaffSessionUser; response: null }
  | { owner: null; response: NextResponse }
> {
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

function hasValidPrice(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(value)
  );
}

function hasValidImageUrl(value: string): boolean {
  const imageUrl = value.trim();
  if (imageUrl === "") {
    return true;
  }

  if (imageUrl.length > 2048 || /[\u0000-\u001f]/.test(imageUrl)) {
    return false;
  }

  if (imageUrl.startsWith("/") && !imageUrl.startsWith("//")) {
    return true;
  }

  try {
    const url = new URL(imageUrl);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

async function getOwnerMenuDishes(): Promise<OwnerMenuDish[]> {
  const rows = await executeQuery<OwnerMenuDish>(
    `SELECT
       dishes.id::text AS id,
       dishes.category_id::text AS "categoryId",
       food_categories.name AS "categoryName",
       dishes.name,
       dishes.description,
       dishes.price::text AS price,
       dishes.image_url AS "imageUrl",
       dishes.is_active AS "isActive"
     FROM dishes
     INNER JOIN food_categories
       ON dishes.category_id = food_categories.id
     ORDER BY food_categories.name, dishes.name`,
  );

  return rows;
}

export async function GET(request: NextRequest) {
  const authorization = await authorizeOwner(request);
  if (authorization.response) {
    return authorization.response;
  }

  try {
    const [categories, dishes] = await Promise.all([
      executeQuery<OwnerMenuCategory>(
        `SELECT id::text AS id, name
         FROM food_categories
         ORDER BY name`,
      ),
      getOwnerMenuDishes(),
    ]);

    return jsonResponse({ success: true, categories, dishes }, 200);
  } catch (error) {
    console.error("Gabim gjatë leximit të menysë për pronarin:", error);
    return jsonResponse(
      { success: false, error: "Menuja nuk mund të ngarkohej." },
      500,
    );
  }
}

export async function POST(request: NextRequest) {
  const authorization = await authorizeOwner(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("owner-menu:owner:minute", authorization.owner.id, 20, 60),
    rateLimitRule("owner-menu:owner:hour", authorization.owner.id, 100, 3600),
    rateLimitRule("owner-menu:ip:minute", ip, 120, 60),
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
    Object.keys(body).length !== 5 ||
    typeof body.name !== "string" ||
    body.name.trim().length === 0 ||
    body.name.trim().length > 200 ||
    typeof body.description !== "string" ||
    body.description.length > 5000 ||
    !hasValidPrice(body.price) ||
    typeof body.categoryId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      body.categoryId,
    ) ||
    typeof body.imageUrl !== "string" ||
    !hasValidImageUrl(body.imageUrl)
  ) {
    return jsonResponse(
      { success: false, error: "Të dhënat e produktit janë të pavlefshme." },
      400,
    );
  }

  try {
    const dishes = await executeQuery<OwnerMenuDish>(
      `WITH inserted_dish AS (
         INSERT INTO dishes (
           category_id,
           name,
           description,
           price,
           image_url,
           is_active
         )
         SELECT
           food_categories.id,
           $2,
           NULLIF(BTRIM($3), ''),
           $4::numeric,
           NULLIF(BTRIM($5), ''),
           TRUE
         FROM food_categories
         WHERE food_categories.id = $1::uuid
         RETURNING
           id,
           category_id,
           name,
           description,
           price,
           image_url,
           is_active
       )
       SELECT
         inserted_dish.id::text AS id,
         inserted_dish.category_id::text AS "categoryId",
         food_categories.name AS "categoryName",
         inserted_dish.name,
         inserted_dish.description,
         inserted_dish.price::text AS price,
         inserted_dish.image_url AS "imageUrl",
         inserted_dish.is_active AS "isActive"
       FROM inserted_dish
       INNER JOIN food_categories
         ON inserted_dish.category_id = food_categories.id`,
      [
        body.categoryId,
        body.name.trim(),
        body.description,
        body.price,
        body.imageUrl.trim(),
      ],
    );
    const dish = dishes[0];

    if (!dish) {
      return jsonResponse(
        { success: false, error: "Kategoria e zgjedhur nuk u gjet." },
        400,
      );
    }

    return jsonResponse({ success: true, dish }, 201);
  } catch (error) {
    console.error("Gabim gjatë shtimit të produktit në menu:", error);
    return jsonResponse(
      { success: false, error: "Produkti nuk mund të shtohej në menu." },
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
    rateLimitRule("owner-menu:owner:minute", authorization.owner.id, 30, 60),
    rateLimitRule("owner-menu:owner:hour", authorization.owner.id, 180, 3600),
    rateLimitRule("owner-menu:ip:minute", ip, 120, 60),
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
    isRecord(body) &&
    Object.keys(body).length === 2 &&
    typeof body.dishId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      body.dishId,
    ) &&
    body.isActive === true
  ) {
    try {
      const dishes = await executeQuery<OwnerMenuDish>(
        `WITH reactivated_dish AS (
           UPDATE dishes
           SET is_active = TRUE
           WHERE id = $1::uuid
           RETURNING
             id,
             category_id,
             name,
             description,
             price,
             image_url,
             is_active
         )
         SELECT
           reactivated_dish.id::text AS id,
           reactivated_dish.category_id::text AS "categoryId",
           food_categories.name AS "categoryName",
           reactivated_dish.name,
           reactivated_dish.description,
           reactivated_dish.price::text AS price,
           reactivated_dish.image_url AS "imageUrl",
           reactivated_dish.is_active AS "isActive"
         FROM reactivated_dish
         INNER JOIN food_categories
           ON reactivated_dish.category_id = food_categories.id`,
        [body.dishId],
      );
      const dish = dishes[0];

      if (!dish) {
        return jsonResponse(
          { success: false, error: "Produkti nuk u gjet." },
          404,
        );
      }

      return jsonResponse({ success: true, dish }, 200);
    } catch (error) {
      console.error("Gabim gjatë riaktivizimit të produktit në menu:", error);
      return jsonResponse(
        { success: false, error: "Produkti nuk mund të riaktivizohej." },
        500,
      );
    }
  }

  if (
    !isRecord(body) ||
    Object.keys(body).length !== 2 ||
    typeof body.dishId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      body.dishId,
    ) ||
    !hasValidPrice(body.price)
  ) {
    return jsonResponse(
      { success: false, error: "ID-ja e produktit ose çmimi janë të pavlefshëm." },
      400,
    );
  }

  try {
    const dishes = await executeQuery<OwnerMenuDish>(
      `WITH updated_dish AS (
         UPDATE dishes
         SET price = $2::numeric
         WHERE id = $1::uuid
         RETURNING
           id,
           category_id,
           name,
           description,
           price,
           image_url,
           is_active
       )
       SELECT
         updated_dish.id::text AS id,
         updated_dish.category_id::text AS "categoryId",
         food_categories.name AS "categoryName",
         updated_dish.name,
         updated_dish.description,
         updated_dish.price::text AS price,
         updated_dish.image_url AS "imageUrl",
         updated_dish.is_active AS "isActive"
       FROM updated_dish
       INNER JOIN food_categories
         ON updated_dish.category_id = food_categories.id`,
      [body.dishId, body.price],
    );
    const dish = dishes[0];

    if (!dish) {
      return jsonResponse(
        { success: false, error: "Produkti nuk u gjet." },
        404,
      );
    }

    return jsonResponse({ success: true, dish }, 200);
  } catch (error) {
    console.error("Gabim gjatë ndryshimit të çmimit të produktit:", error);
    return jsonResponse(
      { success: false, error: "Çmimi nuk mund të ruhej." },
      500,
    );
  }
}

export async function DELETE(request: NextRequest) {
  const authorization = await authorizeOwner(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("owner-menu-remove:owner:minute", authorization.owner.id, 10, 60),
    rateLimitRule("owner-menu-remove:owner:hour", authorization.owner.id, 60, 3600),
    rateLimitRule("owner-menu-remove:ip:minute", ip, 120, 60),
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
    typeof body.dishId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      body.dishId,
    )
  ) {
    return jsonResponse(
      { success: false, error: "ID-ja e produktit është e pavlefshme." },
      400,
    );
  }

  try {
    const dishes = await executeQuery<OwnerMenuDish>(
      `WITH deactivated_dish AS (
         UPDATE dishes
         SET is_active = FALSE
         WHERE id = $1::uuid
         RETURNING
           id,
           category_id,
           name,
           description,
           price,
           image_url,
           is_active
       )
       SELECT
         deactivated_dish.id::text AS id,
         deactivated_dish.category_id::text AS "categoryId",
         food_categories.name AS "categoryName",
         deactivated_dish.name,
         deactivated_dish.description,
         deactivated_dish.price::text AS price,
         deactivated_dish.image_url AS "imageUrl",
         deactivated_dish.is_active AS "isActive"
       FROM deactivated_dish
       INNER JOIN food_categories
         ON deactivated_dish.category_id = food_categories.id`,
      [body.dishId],
    );
    const dish = dishes[0];

    if (!dish) {
      return jsonResponse(
        { success: false, error: "Produkti nuk u gjet." },
        404,
      );
    }

    return jsonResponse({ success: true, dish }, 200);
  } catch (error) {
    console.error("Gabim gjatë largimit të produktit nga menuja:", error);
    return jsonResponse(
      { success: false, error: "Produkti nuk mund të largohej nga menuja." },
      500,
    );
  }
}
