import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { executeQuery, getDatabase } from "@/lib/db";
import {
  findAndRenewClientSession,
  getSessionToken,
} from "@/lib/client-session";

const MAX_ORDER_QUANTITY = 100;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type OrderableDish = {
  id: string;
  name: string;
  price: string | null;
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

export async function POST(request: NextRequest) {
  const sessionToken = getSessionToken(request);
  if (!sessionToken) {
    return jsonResponse(
      { success: false, error: "Duhet të kyçeni për të bërë porosi." },
      401,
    );
  }

  let client;
  try {
    client = await findAndRenewClientSession(sessionToken);
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit për porosi:", error);
    return jsonResponse(
      { success: false, error: "Sesioni nuk mund të verifikohej." },
      500,
    );
  }

  if (!client) {
    return jsonResponse(
      { success: false, error: "Sesioni është i pavlefshëm ose ka skaduar." },
      401,
    );
  }

  if (client.role !== "client") {
    return jsonResponse(
      { success: false, error: "Vetëm klientët mund të bëjnë porosi." },
      403,
    );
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
    Object.keys(body).length !== 2 ||
    !Object.hasOwn(body, "dishId") ||
    !Object.hasOwn(body, "quantity")
  ) {
    return jsonResponse(
      {
        success: false,
        error: "Dërgoni vetëm UUID-në e pjatës dhe sasinë.",
      },
      400,
    );
  }

  const dishId = body.dishId;
  const quantity = body.quantity;

  if (
    typeof dishId !== "string" ||
    !UUID_PATTERN.test(dishId) ||
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_ORDER_QUANTITY
  ) {
    return jsonResponse(
      {
        success: false,
        error: `UUID-ja e pjatës ose sasia është e pavlefshme. Sasia duhet të jetë 1-${MAX_ORDER_QUANTITY}.`,
      },
      400,
    );
  }

  try {
    const dishes = await executeQuery<OrderableDish>(
      `SELECT id::text AS id, name, price::text AS price
       FROM dishes
       WHERE id = $1::uuid
       LIMIT 1`,
      [dishId],
    );
    const dish = dishes[0];

    if (!dish) {
      return jsonResponse(
        { success: false, error: "Pjata nuk u gjet." },
        404,
      );
    }

    if (dish.price === null || !Number.isFinite(Number(dish.price))) {
      return jsonResponse(
        { success: false, error: "Pjata nuk ka çmim të vlefshëm." },
        409,
      );
    }

    if (Number(dish.price) < 0) {
      return jsonResponse(
        { success: false, error: "Pjata nuk ka çmim të vlefshëm." },
        409,
      );
    }

    const orderId = randomUUID();
    const sql = getDatabase();
    const transactionResults = await sql.transaction([
      sql.query(
        `WITH selected_dish AS MATERIALIZED (
           SELECT id, name, price
           FROM dishes
           WHERE id = $1::uuid
             AND price IS NOT NULL
             AND price >= 0
           FOR SHARE
         ),
         created_order AS (
           INSERT INTO orders (id, client_id, total_amount)
           SELECT $2::uuid, $3::uuid, selected_dish.price * $4::integer
           FROM selected_dish
           RETURNING id, status::text AS status, total_amount
         ),
         created_item AS (
           INSERT INTO order_items (
             order_id,
             dish_id,
             dish_name,
             quantity,
             unit_price
           )
           SELECT
             created_order.id,
             selected_dish.id,
             selected_dish.name,
             $4::integer,
             selected_dish.price
           FROM created_order
           CROSS JOIN selected_dish
           RETURNING order_id
         )
         SELECT
           created_order.id::text AS id,
           created_order.status,
           created_order.total_amount::text AS total_amount
         FROM created_order
         INNER JOIN created_item
           ON created_item.order_id = created_order.id`,
        [dishId, orderId, client.id, quantity],
      ),
    ]);

    const createdOrder = transactionResults[0]?.[0];
    if (!createdOrder) {
      return jsonResponse(
        {
          success: false,
          error: "Pjata ndryshoi gjatë porositjes. Rifreskoni menynë.",
        },
        409,
      );
    }

    if (
      typeof createdOrder.id !== "string" ||
      typeof createdOrder.status !== "string" ||
      typeof createdOrder.total_amount !== "string"
    ) {
      throw new Error("Përgjigjja e krijimit të porosisë është e pavlefshme.");
    }

    return jsonResponse(
      {
        success: true,
        orderId: createdOrder.id,
        status: createdOrder.status,
        totalAmount: createdOrder.total_amount,
      },
      201,
    );
  } catch (error) {
    console.error("Gabim gjatë krijimit të porosisë:", error);
    return jsonResponse(
      { success: false, error: "Porosia nuk mund të ruhej. Provoni përsëri." },
      500,
    );
  }
}
