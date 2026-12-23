import { NextResponse, type NextRequest } from "next/server";
import { getStaffSession } from "@/lib/client-session";
import { executeQuery } from "@/lib/db";

type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready"
  | "completed"
  | "cancelled";

type FulfillmentType = "standard" | "delivery";

type OrderItem = {
  name: string;
  quantity: number;
  unitPrice: string;
};

type OwnerOrderRow = {
  id: string;
  order_number: string;
  client_name: string | null;
  fulfillment_type: FulfillmentType;
  delivery_address: string | null;
  status: OrderStatus;
  total_amount: string;
  created_at: string;
  items_json: string;
};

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

function parseOrderItems(itemsJson: string): OrderItem[] {
  const items: unknown = JSON.parse(itemsJson);
  if (!Array.isArray(items)) {
    throw new Error("Artikujt e porosisë nuk janë në formatin e pritur.");
  }

  return items.map((item) => {
    if (
      !isRecord(item) ||
      typeof item.name !== "string" ||
      typeof item.quantity !== "number" ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      typeof item.unitPrice !== "string"
    ) {
      throw new Error("Të dhënat e një artikulli të porosisë janë të pavlefshme.");
    }

    return {
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    };
  });
}

export async function GET(request: NextRequest) {
  let owner;

  try {
    owner = await getStaffSession(request, ["owner"]);
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit të pronarit:", error);
    return jsonResponse(
      { success: false, error: "Sesioni nuk mund të verifikohej." },
      500,
    );
  }

  if (!owner) {
    return jsonResponse(
      { success: false, error: "Duhet të kyçeni si pronar." },
      401,
    );
  }

  const requestedLimit = request.nextUrl.searchParams.get("limit");
  let orderLimit: number | null = null;
  if (requestedLimit !== null) {
    orderLimit = Number(requestedLimit);
    if (!Number.isInteger(orderLimit) || orderLimit < 3 || orderLimit > 5) {
      return jsonResponse(
        { success: false, error: "Kufiri i porosive duhet të jetë 3–5." },
        400,
      );
    }
  }

  try {
    const orders = await executeQuery<OwnerOrderRow>(
      `SELECT
         orders.id::text AS id,
         orders.order_number::text AS order_number,
         COALESCE(
           NULLIF(
             BTRIM(CONCAT_WS(' ', users.first_name, users.last_name)),
             ''
           ),
           NULLIF(users.email, '')
         ) AS client_name,
         orders.fulfillment_type::text AS fulfillment_type,
         orders.delivery_address,
         orders.status::text AS status,
         orders.total_amount::text AS total_amount,
         orders.created_at::text AS created_at,
         COALESCE(
           json_agg(
             json_build_object(
               'name',
               COALESCE(
                 NULLIF(order_items.dish_name, ''),
                 dishes.name,
                 'Pjatë e padisponueshme'
               ),
               'quantity', order_items.quantity,
               'unitPrice', order_items.unit_price::text
             )
             ORDER BY order_items.created_at, order_items.id
           ) FILTER (WHERE order_items.id IS NOT NULL),
           '[]'::json
         )::text AS items_json
       FROM orders
       LEFT JOIN users ON users.id = orders.client_id
       LEFT JOIN order_items ON order_items.order_id = orders.id
       LEFT JOIN dishes ON dishes.id = order_items.dish_id
       GROUP BY
         orders.id,
         orders.order_number,
         orders.client_id,
         orders.fulfillment_type,
         orders.delivery_address,
         orders.status,
         orders.total_amount,
         orders.created_at,
         users.first_name,
         users.last_name,
         users.email
       ORDER BY orders.created_at DESC, orders.id DESC
       ${orderLimit === null ? "" : "LIMIT $1::integer"}`,
      orderLimit === null ? [] : [orderLimit],
    );

    return jsonResponse(
      {
        success: true,
        orders: orders.map((order) => ({
          id: order.id,
          orderNumber: order.order_number,
          clientName: order.client_name,
          fulfillmentType: order.fulfillment_type,
          deliveryAddress: order.delivery_address,
          status: order.status,
          totalAmount: order.total_amount,
          createdAt: order.created_at,
          items: parseOrderItems(order.items_json),
        })),
      },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë leximit të porosive për pronarin:", error);
    return jsonResponse(
      { success: false, error: "Porositë nuk mund të ngarkoheshin." },
      500,
    );
  }
}
