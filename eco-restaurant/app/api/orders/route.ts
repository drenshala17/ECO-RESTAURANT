import { createHash, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { executeQuery, getDatabase } from "@/lib/db";
import {
  findAndRenewClientSession,
  getSessionToken,
} from "@/lib/client-session";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

const MAX_ORDER_QUANTITY = 100;
const MAX_ORDER_ITEMS = 50;
const MAX_ORDER_TOTAL_CENTS = 9_999_999_999;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type OrderableDish = {
  id: string;
  name: string;
  price: string | null;
};

type RequestedOrderItem = {
  dishId: string;
  quantity: number;
};

type IdempotentOrderRow = {
  id: string;
  order_number: string;
  status: OrderStatus;
  total_amount: string;
  idempotency_request_hash: string;
  cancellation_remaining_ms: string;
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

function parsePriceCents(price: string | null): number | null {
  if (price === null || !/^\d+(?:\.\d{1,2})?$/.test(price)) {
    return null;
  }

  const [wholePart, fractionPart = ""] = price.split(".");
  return Number(wholePart) * 100 + Number(fractionPart.padEnd(2, "0"));
}

function isRequestedOrderItem(value: unknown): value is RequestedOrderItem {
  return (
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    typeof value.dishId === "string" &&
    UUID_PATTERN.test(value.dishId) &&
    typeof value.quantity === "number" &&
    Number.isInteger(value.quantity) &&
    value.quantity >= 1 &&
    value.quantity <= MAX_ORDER_QUANTITY
  );
}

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
  requestHashes: string[],
): Promise<NextResponse | null> {
  const rows = await executeQuery<IdempotentOrderRow>(
    `SELECT
       id::text AS id,
       order_number::text AS order_number,
       status::text AS status,
       total_amount::text AS total_amount,
       idempotency_request_hash,
       GREATEST(
         0,
         CEIL(
           EXTRACT(
             EPOCH FROM (
               created_at + INTERVAL '20 seconds' - clock_timestamp()
             )
           ) * 1000
         )
       )::bigint::text AS cancellation_remaining_ms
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

  if (!requestHashes.includes(existingOrder.idempotency_request_hash)) {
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
      orderId: existingOrder.id,
      orderNumber: existingOrder.order_number,
      status: existingOrder.status,
      totalAmount: existingOrder.total_amount,
      cancellationRemainingMs: Number(existingOrder.cancellation_remaining_ms),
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

  const requestedOrderId = request.nextUrl.searchParams.get("orderId");
  if (requestedOrderId !== null && !UUID_PATTERN.test(requestedOrderId)) {
    return jsonResponse(
      { success: false, error: "UUID-ja e porosisë është e pavlefshme." },
      400,
    );
  }

  try {
    if (requestedOrderId !== null) {
      const orders = await executeQuery<{
        id: string;
        status: OrderStatus;
      }>(
        `SELECT id::text AS id, status::text AS status
         FROM orders
         WHERE id = $1::uuid
           AND client_id = $2::uuid
         LIMIT 1`,
        [requestedOrderId, client.id],
      );
      const order = orders[0];
      if (!order) {
        return jsonResponse(
          { success: false, error: "Porosia nuk u gjet." },
          404,
        );
      }

      return jsonResponse(
        {
          success: true,
          order: { orderId: order.id, status: order.status },
        },
        200,
      );
    }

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

  if (!isRecord(body)) {
    return jsonResponse(
      {
        success: false,
        error: "Të dhënat e porosisë janë të pavlefshme.",
      },
      400,
    );
  }

  let requestedItems: RequestedOrderItem[];
  const isLegacySingleItem = Object.hasOwn(body, "dishId");
  if (isLegacySingleItem) {
    const legacyItem = {
      dishId: body.dishId,
      quantity: body.quantity,
    };
    if (
      Object.keys(body).some(
        (key) =>
          key !== "dishId" &&
          key !== "quantity" &&
          key !== "fulfillmentType" &&
          key !== "deliveryAddress",
      ) ||
      !isRequestedOrderItem(legacyItem)
    ) {
      return jsonResponse(
        {
          success: false,
          error: "UUID-ja e pjatës ose sasia është e pavlefshme.",
        },
        400,
      );
    }

    requestedItems = [legacyItem];
  } else {
    if (
      !Object.hasOwn(body, "items") ||
      Object.keys(body).some(
        (key) =>
          key !== "items" &&
          key !== "fulfillmentType" &&
          key !== "deliveryAddress",
      ) ||
      !Array.isArray(body.items) ||
      body.items.length === 0 ||
      body.items.length > MAX_ORDER_ITEMS ||
      !body.items.every(isRequestedOrderItem)
    ) {
      return jsonResponse(
        {
          success: false,
          error: `Dërgoni 1-${MAX_ORDER_ITEMS} ushqime me UUID dhe sasi të vlefshme.`,
        },
        400,
      );
    }

    requestedItems = body.items.map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
    }));
  }

  const fulfillmentType = Object.hasOwn(body, "fulfillmentType")
    ? body.fulfillmentType
    : "standard";
  if (fulfillmentType !== "standard" && fulfillmentType !== "delivery") {
    return jsonResponse(
      { success: false, error: "Lloji i porosisë është i pavlefshëm." },
      400,
    );
  }

  let deliveryAddress: string | null = null;
  if (fulfillmentType === "delivery") {
    if (typeof body.deliveryAddress !== "string") {
      return jsonResponse(
        { success: false, error: "Shkruani adresën e dorëzimit." },
        400,
      );
    }

    deliveryAddress = body.deliveryAddress.trim();
    if (
      !deliveryAddress ||
      Array.from(deliveryAddress).length > 500 ||
      deliveryAddress.includes("\0")
    ) {
      return jsonResponse(
        {
          success: false,
          error: "Adresa duhet të ketë 1-500 karaktere të vlefshme.",
        },
        400,
      );
    }
  }

  const normalizedItems = requestedItems
    .map((item) => ({
      dishId: item.dishId.toLowerCase(),
      quantity: item.quantity,
    }))
    .sort((left, right) =>
      left.dishId < right.dishId ? -1 : left.dishId > right.dishId ? 1 : 0,
    );
  if (
    new Set(normalizedItems.map((item) => item.dishId)).size !==
    normalizedItems.length
  ) {
    return jsonResponse(
      {
        success: false,
        error: "Një ushqim mund të shfaqet vetëm një herë në porosi.",
      },
      400,
    );
  }

  const addressHashField = deliveryAddress ? { deliveryAddress } : {};
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify({
        items: normalizedItems,
        fulfillmentType,
        ...addressHashField,
      }),
    )
    .digest("hex");
  const requestHashes = [requestHash];
  if (normalizedItems.length === 1) {
    const singleItem = normalizedItems[0];
    if (singleItem) {
      requestHashes.push(
        createHash("sha256")
          .update(
            JSON.stringify({
              dishId: singleItem.dishId,
              quantity: singleItem.quantity,
              fulfillmentType,
              ...addressHashField,
            }),
          )
          .digest("hex"),
      );
    }
  }

  try {
    const replayResponse = await getIdempotentOrderResponse(
      client.id,
      idempotencyKey,
      requestHashes,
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

    const requestedDishIds = normalizedItems.map((item) => item.dishId);
    const dishes = await executeQuery<OrderableDish>(
      `SELECT id::text AS id, name, price::text AS price
       FROM dishes
       WHERE id = ANY($1::uuid[])
         AND is_active = TRUE
       ORDER BY id`,
      [requestedDishIds],
    );
    if (dishes.length !== normalizedItems.length) {
      return jsonResponse(
        {
          success: false,
          error: "Një ose më shumë ushqime nuk u gjetën ose nuk janë aktive.",
        },
        404,
      );
    }

    const dishesById = new Map(
      dishes.map((dish) => [dish.id.toLowerCase(), dish]),
    );
    let orderTotalCents = 0;
    for (const item of normalizedItems) {
      const dish = dishesById.get(item.dishId);
      const priceCents = parsePriceCents(dish?.price ?? null);
      if (priceCents === null) {
        return jsonResponse(
          {
            success: false,
            error: "Një ose më shumë ushqime nuk kanë çmim të vlefshëm.",
          },
          409,
        );
      }

      orderTotalCents += priceCents * item.quantity;
      if (orderTotalCents > MAX_ORDER_TOTAL_CENTS) {
        return jsonResponse(
          { success: false, error: "Totali i porosisë tejkalon kufirin." },
          400,
        );
      }
    }

    const orderId = randomUUID();
    const sql = getDatabase();
    const transactionResults = await sql.transaction([
      sql.query(
        `WITH requested_items AS MATERIALIZED (
           SELECT
             (item->>'dishId')::uuid AS dish_id,
             (item->>'quantity')::integer AS quantity
           FROM jsonb_array_elements($1::jsonb) AS item
         ),
         selected_dishes AS MATERIALIZED (
           SELECT
             dishes.id,
             dishes.name,
             dishes.price,
             requested_items.quantity
           FROM requested_items
           INNER JOIN dishes
             ON dishes.id = requested_items.dish_id
           WHERE dishes.is_active = TRUE
             AND dishes.price IS NOT NULL
             AND dishes.price >= 0
           ORDER BY dishes.id
           FOR SHARE OF dishes
         ),
         order_totals AS (
           SELECT SUM(selected_dishes.price * selected_dishes.quantity) AS total
           FROM selected_dishes
           HAVING COUNT(*) = (SELECT COUNT(*) FROM requested_items)
         ),
         created_order AS (
           INSERT INTO orders (
             id,
             client_id,
             fulfillment_type,
             delivery_address,
             total_amount,
             idempotency_key,
             idempotency_request_hash
           )
           SELECT
             $2::uuid,
             $3::uuid,
             $4::text,
             $7::varchar,
             order_totals.total,
             $5::uuid,
             $6::text
           FROM order_totals
           WHERE $4::text <> 'delivery'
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
             total_amount,
             created_at
         ),
         updated_client_profile AS (
             UPDATE users
             SET delivery_address = $7::varchar,
                 updated_at = clock_timestamp()
             WHERE id = $3::uuid
               AND $4::text = 'delivery'
               AND EXISTS (SELECT 1 FROM created_order)
             RETURNING id
         ),
         created_items AS (
           INSERT INTO order_items (
             order_id,
             dish_id,
             dish_name,
             quantity,
             unit_price
           )
           SELECT
             created_order.id,
             selected_dishes.id,
             selected_dishes.name,
             selected_dishes.quantity,
             selected_dishes.price
           FROM created_order
           CROSS JOIN selected_dishes
           RETURNING order_id
         )
         SELECT
           created_order.order_number,
           created_order.status,
           created_order.total_amount::text AS total_amount,
           created_order.id::text AS order_id,
           GREATEST(
             0,
             CEIL(
               EXTRACT(
                 EPOCH FROM (
                   created_order.created_at
                   + INTERVAL '20 seconds'
                   - clock_timestamp()
                 )
               ) * 1000
             )
           )::bigint::text AS cancellation_remaining_ms,
           COUNT(created_items.order_id)::integer AS created_item_count
         FROM created_order
         INNER JOIN created_items
           ON created_items.order_id = created_order.id
         GROUP BY
           created_order.id,
           created_order.order_number,
           created_order.status,
           created_order.total_amount,
           created_order.created_at`,
        [
          JSON.stringify(normalizedItems),
          orderId,
          client.id,
          fulfillmentType,
          idempotencyKey,
          requestHash,
          deliveryAddress,
        ],
      ),
    ]);

    const createdOrder = transactionResults[0]?.[0];
    if (!createdOrder) {
      const replayResponse = await getIdempotentOrderResponse(
        client.id,
        idempotencyKey,
        requestHashes,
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
          error:
            "Një ushqim ndryshoi gjatë porositjes. Rifreskoni menynë dhe provoni përsëri.",
        },
        409,
      );
    }

    if (
      typeof createdOrder.order_number !== "string" ||
      typeof createdOrder.status !== "string" ||
      typeof createdOrder.total_amount !== "string" ||
      typeof createdOrder.order_id !== "string" ||
      typeof createdOrder.cancellation_remaining_ms !== "string"
    ) {
      throw new Error("Përgjigjja e krijimit të porosisë është e pavlefshme.");
    }

    return jsonResponse(
      {
        success: true,
        orderId: createdOrder.order_id,
        orderNumber: createdOrder.order_number,
        status: createdOrder.status,
        totalAmount: createdOrder.total_amount,
        cancellationRemainingMs: Number(
          createdOrder.cancellation_remaining_ms,
        ),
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

export async function PATCH(request: NextRequest) {
  const sessionToken = getSessionToken(request);
  if (!sessionToken) {
    const rateLimitResponse = await limitUnverifiedOrderRequest(request);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }

    return jsonResponse(
      { success: false, error: "Duhet të kyçeni për të anuluar porosinë." },
      401,
    );
  }

  let client;
  try {
    client = await findAndRenewClientSession(sessionToken);
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit për anulim:", error);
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
      { success: false, error: "Vetëm klientët mund të anulojnë porosi." },
      403,
    );
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("order-cancellations:client:minute", client.id, 5, 60),
    rateLimitRule("order-cancellations:client:10min", client.id, 20, 600),
    rateLimitRule("order-cancellations:ip:minute", ip, 120, 60),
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
    typeof body.orderId !== "string" ||
    !UUID_PATTERN.test(body.orderId)
  ) {
    return jsonResponse(
      { success: false, error: "Dërgoni vetëm UUID-në e porosisë." },
      400,
    );
  }

  try {
    const database = getDatabase();
    const transactionResults = await database.transaction([
      database.query(
        `WITH order_to_lock AS MATERIALIZED (
           SELECT id, client_id, status, created_at
           FROM orders
           WHERE id = $1::uuid
           FOR UPDATE
         ),
         cancelled_order AS (
           UPDATE orders
           SET status = 'cancelled'::order_status,
               updated_at = clock_timestamp()
           FROM order_to_lock
           WHERE orders.id = order_to_lock.id
             AND order_to_lock.client_id = $2::uuid
             AND order_to_lock.status = 'pending'::order_status
             AND order_to_lock.created_at >
               clock_timestamp() - INTERVAL '20 seconds'
           RETURNING orders.id::text AS order_id,
                     orders.status::text AS status
         )
         SELECT
           CASE
             WHEN order_to_lock.id IS NULL THEN 'not_found'
             WHEN order_to_lock.client_id <> $2::uuid THEN 'forbidden'
             WHEN cancelled_order.order_id IS NOT NULL THEN 'cancelled'
             WHEN order_to_lock.status = 'cancelled'::order_status
               THEN 'cancelled'
             WHEN order_to_lock.status <> 'pending'::order_status
               THEN 'not_pending'
             ELSE 'expired'
           END AS outcome,
           COALESCE(
             cancelled_order.order_id,
             order_to_lock.id::text
           ) AS order_id,
           COALESCE(
             cancelled_order.status,
             order_to_lock.status::text
           ) AS current_status
         FROM (SELECT 1) AS request
         LEFT JOIN order_to_lock ON TRUE
         LEFT JOIN cancelled_order ON TRUE`,
        [body.orderId, client.id],
      ),
    ]);

    const cancellation: unknown = transactionResults[0]?.[0];
    if (
      !isRecord(cancellation) ||
      typeof cancellation.outcome !== "string" ||
      (cancellation.current_status !== null &&
        typeof cancellation.current_status !== "string")
    ) {
      throw new Error("Përgjigjja e anulimit të porosisë është e pavlefshme.");
    }

    if (
      cancellation.outcome === "not_found" ||
      cancellation.outcome === "forbidden"
    ) {
      return jsonResponse(
        { success: false, error: "Porosia nuk u gjet." },
        404,
      );
    }

    if (cancellation.outcome === "not_pending") {
      return jsonResponse(
        {
          success: false,
          error: "Porosia nuk mund të anulohet pasi është pranuar ose ndryshuar.",
          status: cancellation.current_status,
        },
        409,
      );
    }

    if (cancellation.outcome === "expired") {
      return jsonResponse(
        {
          success: false,
          error: "Afati 20-sekondësh për anulimin e porosisë ka kaluar.",
          status: cancellation.current_status,
        },
        409,
      );
    }

    if (
      cancellation.outcome !== "cancelled" ||
      typeof cancellation.order_id !== "string"
    ) {
      throw new Error("Përgjigjja e anulimit të porosisë është e pavlefshme.");
    }

    return jsonResponse(
      {
        success: true,
        orderId: cancellation.order_id,
        status: "cancelled",
      },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë anulimit të porosisë:", error);
    return jsonResponse(
      { success: false, error: "Porosia nuk mund të anulohej." },
      500,
    );
  }
}
