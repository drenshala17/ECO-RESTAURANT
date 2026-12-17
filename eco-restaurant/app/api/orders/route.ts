import { createHash, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { executeQuery, getDatabase } from "@/lib/db";
import {
  findAndRenewClientSession,
  getSessionToken,
} from "@/lib/client-session";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

const MAX_ORDER_QUANTITY = 100;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type OrderableDish = {
  id: string;
  name: string;
  price: string | null;
};

type IdempotentOrderRow = {
  order_number: string;
  status: OrderStatus;
  total_amount: string;
  idempotency_request_hash: string;
};

type DeliverySettingRow = {
  delivery_enabled: boolean;
};

type ClientOrderRow = {
  order_number: string;
  status: OrderStatus;
  total_amount: string;
  created_at: string;
  fulfillment_type: FulfillmentType;
  items_json: string;
};

type ClientOrderItem = {
  dishName: string;
  quantity: number;
  unitPrice: string;
};

type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready"
  | "completed"
  | "cancelled";

type FulfillmentType = "standard" | "delivery";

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

async function limitUnverifiedOrderRequest(
  request: NextRequest,
): Promise<NextResponse | null> {
  return enforceRateLimit(request, (ip) => [
    rateLimitRule("orders:ip:minute", ip, 120, 60),
    rateLimitRule("orders:ip:10min", ip, 600, 600),
  ]);
}

function parseClientOrderItems(itemsJson: string): ClientOrderItem[] {
  const items: unknown = JSON.parse(itemsJson);
  if (!Array.isArray(items)) {
    throw new Error("Artikujt e porosisë nuk janë në formatin e pritur.");
  }

  return items.map((item) => {
    if (
      !isRecord(item) ||
      typeof item.dishName !== "string" ||
      typeof item.quantity !== "number" ||
      typeof item.unitPrice !== "string"
    ) {
      throw new Error("Të dhënat e një artikulli të porosisë janë të pavlefshme.");
    }

    return {
      dishName: item.dishName,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    };
  });
}

async function getIdempotentOrderResponse(
  clientId: string,
  idempotencyKey: string,
  requestHash: string,
): Promise<NextResponse | null> {
  const rows = await executeQuery<IdempotentOrderRow>(
    `SELECT
       order_number::text AS order_number,
       status::text AS status,
       total_amount::text AS total_amount,
       idempotency_request_hash
     FROM orders
     WHERE client_id = $1::uuid
       AND idempotency_key = $2::uuid
     LIMIT 1`,
    [clientId, idempotencyKey],
  );
  const existingOrder = rows[0];

  if (!existingOrder) {
    return null;
  }

  if (existingOrder.idempotency_request_hash !== requestHash) {
    return jsonResponse(
      {
        success: false,
        error: "Ky çelës idempotence është përdorur për një porosi tjetër.",
      },
      409,
    );
  }

  return jsonResponse(
    {
      success: true,
      orderNumber: existingOrder.order_number,
      status: existingOrder.status,
      totalAmount: existingOrder.total_amount,
    },
    200,
  );
}

export async function GET(request: NextRequest) {
  const sessionToken = getSessionToken(request);
  if (!sessionToken) {
    return jsonResponse(
      { success: false, error: "Duhet të kyçeni për të parë porositë." },
      401,
    );
  }

  let client;
  try {
    client = await findAndRenewClientSession(sessionToken);
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit për historikun:", error);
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
      { success: false, error: "Vetëm klientët mund të shohin historikun." },
      403,
    );
  }

  try {
    const orders = await executeQuery<ClientOrderRow>(
      `SELECT
         order_number::text AS order_number,
         status::text AS status,
         total_amount::text AS total_amount,
         created_at::text AS created_at,
         fulfillment_type::text AS fulfillment_type,
         COALESCE(
           (
             SELECT json_agg(
               json_build_object(
                 'dishName', order_items.dish_name,
                 'quantity', order_items.quantity,
                 'unitPrice', order_items.unit_price::text
               )
               ORDER BY order_items.created_at, order_items.id
             )::text
             FROM order_items
             WHERE order_items.order_id = orders.id
           ),
           '[]'
         ) AS items_json
       FROM orders
       WHERE orders.client_id = $1::uuid
       ORDER BY created_at DESC, order_number DESC`,
      [client.id],
    );

    return jsonResponse(
      {
        success: true,
        orders: orders.map((order) => ({
          orderNumber: order.order_number,
          status: order.status,
          totalAmount: order.total_amount,
          createdAt: order.created_at,
          fulfillmentType: order.fulfillment_type,
          items: parseClientOrderItems(order.items_json),
        })),
      },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë leximit të historikut të porosive:", error);
    return jsonResponse(
      { success: false, error: "Historiku i porosive nuk mund të ngarkohej." },
      500,
    );
  }
}

export async function POST(request: NextRequest) {
  const sessionToken = getSessionToken(request);
  if (!sessionToken) {
    const rateLimitResponse = await limitUnverifiedOrderRequest(request);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }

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
    const rateLimitResponse = await limitUnverifiedOrderRequest(request);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }

    return jsonResponse(
      { success: false, error: "Sesioni është i pavlefshëm ose ka skaduar." },
      401,
    );
  }

  if (client.role !== "client") {
    const rateLimitResponse = await limitUnverifiedOrderRequest(request);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }

    return jsonResponse(
      { success: false, error: "Vetëm klientët mund të bëjnë porosi." },
      403,
    );
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("orders:client:minute", client.id, 5, 60),
    rateLimitRule("orders:client:10min", client.id, 20, 600),
    rateLimitRule("orders:ip:minute", ip, 120, 60),
    rateLimitRule("orders:ip:10min", ip, 600, 600),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const idempotencyKey = request.headers.get("Idempotency-Key")?.trim();
  if (!idempotencyKey || !UUID_PATTERN.test(idempotencyKey)) {
    return jsonResponse(
      { success: false, error: "Dërgoni një çelës idempotence të vlefshëm." },
      400,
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
    !Object.hasOwn(body, "dishId") ||
    !Object.hasOwn(body, "quantity") ||
    Object.keys(body).some(
      (key) => key !== "dishId" && key !== "quantity" && key !== "fulfillmentType",
    )
  ) {
    return jsonResponse(
      {
        success: false,
        error: "Dërgoni UUID-në e pjatës, sasinë dhe llojin e porosisë.",
      },
      400,
    );
  }

  const dishId = body.dishId;
  const quantity = body.quantity;
  const fulfillmentType = Object.hasOwn(body, "fulfillmentType")
    ? body.fulfillmentType
    : "standard";

  if (
    typeof dishId !== "string" ||
    !UUID_PATTERN.test(dishId) ||
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_ORDER_QUANTITY ||
    (fulfillmentType !== "standard" && fulfillmentType !== "delivery")
  ) {
    return jsonResponse(
      {
        success: false,
        error: `UUID-ja e pjatës, sasia ose lloji i porosisë është i pavlefshëm. Sasia duhet të jetë 1-${MAX_ORDER_QUANTITY}.`,
      },
      400,
    );
  }

  const requestHash = createHash("sha256")
    .update(
      JSON.stringify({
        dishId: dishId.toLowerCase(),
        quantity,
        fulfillmentType,
      }),
    )
    .digest("hex");

  try {
    const replayResponse = await getIdempotentOrderResponse(
      client.id,
      idempotencyKey,
      requestHash,
    );
    if (replayResponse) {
      return replayResponse;
    }

    if (fulfillmentType === "delivery") {
      const settings = await executeQuery<DeliverySettingRow>(
        "SELECT delivery_enabled FROM restaurant_settings WHERE id = 1",
      );
      const deliverySetting = settings[0];

      if (!deliverySetting) {
        throw new Error("Konfigurimi global i Delivery nuk u gjet.");
      }

      if (!deliverySetting.delivery_enabled) {
        return jsonResponse(
          {
            success: false,
            error: "Porositë me Delivery janë përkohësisht të çaktivizuara.",
          },
          403,
        );
      }
    }

    const dishes = await executeQuery<OrderableDish>(
      `SELECT id::text AS id, name, price::text AS price
       FROM dishes
       WHERE id = $1::uuid
         AND is_active = TRUE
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
             AND is_active = TRUE
             AND price IS NOT NULL
             AND price >= 0
           FOR SHARE
         ),
         created_order AS (
           INSERT INTO orders (
             id,
             client_id,
             fulfillment_type,
             total_amount,
             idempotency_key,
             idempotency_request_hash
           )
           SELECT
             $2::uuid,
             $3::uuid,
             $5::text,
             selected_dish.price * $4::integer,
             $6::uuid,
             $7::text
           FROM selected_dish
           WHERE $5::text <> 'delivery'
             OR EXISTS (
               SELECT 1
               FROM restaurant_settings
               WHERE id = 1 AND delivery_enabled = TRUE
             )
           ON CONFLICT (client_id, idempotency_key)
             WHERE idempotency_key IS NOT NULL
           DO NOTHING
           RETURNING
             id,
             order_number::text AS order_number,
             status::text AS status,
             total_amount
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
           created_order.order_number,
           created_order.status,
           created_order.total_amount::text AS total_amount
         FROM created_order
         INNER JOIN created_item
           ON created_item.order_id = created_order.id`,
        [
          dishId,
          orderId,
          client.id,
          quantity,
          fulfillmentType,
          idempotencyKey,
          requestHash,
        ],
      ),
    ]);

    const createdOrder = transactionResults[0]?.[0];
    if (!createdOrder) {
      const replayResponse = await getIdempotentOrderResponse(
        client.id,
        idempotencyKey,
        requestHash,
      );
      if (replayResponse) {
        return replayResponse;
      }

      if (fulfillmentType === "delivery") {
        const settings = await executeQuery<DeliverySettingRow>(
          "SELECT delivery_enabled FROM restaurant_settings WHERE id = 1",
        );
        const deliverySetting = settings[0];

        if (!deliverySetting) {
          throw new Error("Konfigurimi global i Delivery nuk u gjet.");
        }

        if (!deliverySetting.delivery_enabled) {
          return jsonResponse(
            {
              success: false,
              error: "Porositë me Delivery janë përkohësisht të çaktivizuara.",
            },
            403,
          );
        }
      }

      return jsonResponse(
        {
          success: false,
          error: "Pjata ndryshoi gjatë porositjes. Rifreskoni menynë.",
        },
        409,
      );
    }

    if (
      typeof createdOrder.order_number !== "string" ||
      typeof createdOrder.status !== "string" ||
      typeof createdOrder.total_amount !== "string"
    ) {
      throw new Error("Përgjigjja e krijimit të porosisë është e pavlefshme.");
    }

    return jsonResponse(
      {
        success: true,
        orderNumber: createdOrder.order_number,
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
