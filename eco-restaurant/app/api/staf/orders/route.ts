import { NextResponse, type NextRequest } from "next/server";
import { executeQuery } from "@/lib/db";
import {
  findAndRenewStaffSession,
  getStaffSessionToken,
  type StaffSessionUser,
} from "@/lib/client-session";
import {
  sendOrderStatusPush,
  type OrderPushResult,
} from "@/lib/web-push";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready"
  | "completed"
  | "cancelled";

type NextOrderStatus = "confirmed" | "preparing" | "ready" | "completed";

type OrderItem = {
  dishName: string;
  quantity: number;
  unitPrice: string;
};

type FulfillmentType = "standard" | "delivery";

type OrderRow = {
  id: string;
  order_number: string;
  client_name: string;
  fulfillment_type: FulfillmentType;
  delivery_address: string | null;
  status: OrderStatus;
  total_amount: string;
  created_at: string;
  items_json: string;
  pending_count: string;
  confirmed_count: string;
  preparing_count: string;
  ready_count: string;
  cancelled_count: string;
};

type UpdatedOrderRow = {
  id: string;
  client_id: string;
  order_number: string;
  status: OrderStatus;
};

type InventoryAcceptanceRow = {
  outcome:
    | "accepted"
    | "not_found"
    | "conflict"
    | "recipe_missing"
    | "insufficient_stock"
    | "unit_mismatch";
  updated_order_id: string | null;
  updated_client_id: string | null;
  updated_order_number: string | null;
  updated_status: OrderStatus | null;
  issue_ingredient_name: string | null;
  issue_ingredient_unit: string | null;
  required_quantity: string | null;
  available_quantity: string | null;
};

const ACTIVE_ORDERS_PER_SECTION_LIMIT = 25;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const previousStatusByNext: Record<NextOrderStatus, OrderStatus> = {
  confirmed: "pending",
  preparing: "confirmed",
  ready: "preparing",
  completed: "ready",
};

function isNextOrderStatus(value: unknown): value is NextOrderStatus {
  return (
    typeof value === "string" &&
    Object.hasOwn(previousStatusByNext, value)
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

async function authorizeChef(
  request: NextRequest,
): Promise<
  | { staff: StaffSessionUser; response: null }
  | { staff: null; response: NextResponse }
> {
  const token = getStaffSessionToken(request);
  if (!token) {
    return {
      staff: null,
      response: jsonResponse(
        { success: false, error: "Duhet të kyçeni si kuzhinier." },
        401,
      ),
    };
  }

  let staff: StaffSessionUser | null;
  try {
    staff = await findAndRenewStaffSession(token);
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit të kuzhinierit:", error);
    return {
      staff: null,
      response: jsonResponse(
        { success: false, error: "Sesioni nuk mund të verifikohej." },
        500,
      ),
    };
  }

  if (!staff) {
    return {
      staff: null,
      response: jsonResponse(
        { success: false, error: "Sesioni është i pavlefshëm ose ka skaduar." },
        401,
      ),
    };
  }

  if (staff.role !== "chef") {
    return {
      staff: null,
      response: jsonResponse(
        { success: false, error: "Vetëm kuzhinierët mund të menaxhojnë porositë." },
        403,
      ),
    };
  }

  return { staff, response: null };
}

function parseOrderItems(itemsJson: string): OrderItem[] {
  const items: unknown = JSON.parse(itemsJson);
  if (!Array.isArray(items)) {
    throw new Error("Përgjigjja e artikujve të porosisë nuk është listë.");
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

export async function GET(request: NextRequest) {
  const authorization = await authorizeChef(request);
  if (authorization.response) {
    return authorization.response;
  }

  try {
    const orders = await executeQuery<OrderRow>(
      `WITH ranked_orders AS MATERIALIZED (
         SELECT
           orders.id,
           orders.order_number,
           CONCAT_WS(' ', users.first_name, users.last_name) AS client_name,
           orders.fulfillment_type,
           orders.delivery_address,
           orders.status,
           orders.total_amount,
           orders.created_at,
           (COUNT(*) FILTER (
             WHERE orders.status = 'pending'::order_status
           ) OVER ())::text AS pending_count,
           (COUNT(*) FILTER (
             WHERE orders.status = 'confirmed'::order_status
           ) OVER ())::text AS confirmed_count,
           (COUNT(*) FILTER (
             WHERE orders.status = 'preparing'::order_status
           ) OVER ())::text AS preparing_count,
           (COUNT(*) FILTER (
             WHERE orders.status = 'ready'::order_status
           ) OVER ())::text AS ready_count,
           (COUNT(*) FILTER (
             WHERE orders.status = 'cancelled'::order_status
           ) OVER ())::text AS cancelled_count,
           ROW_NUMBER() OVER (
             PARTITION BY orders.status
             ORDER BY orders.created_at DESC, orders.id DESC
           ) AS status_position
         FROM orders
         INNER JOIN users ON users.id = orders.client_id
         WHERE orders.status IN (
           'pending'::order_status,
           'confirmed'::order_status,
           'preparing'::order_status,
           'ready'::order_status,
           'cancelled'::order_status
         )
       ),
       active_orders AS MATERIALIZED (
         SELECT
           ranked_orders.id,
           ranked_orders.order_number,
           ranked_orders.client_name,
           ranked_orders.fulfillment_type,
           ranked_orders.delivery_address,
           ranked_orders.status,
           ranked_orders.total_amount,
           ranked_orders.created_at,
           ranked_orders.pending_count,
           ranked_orders.confirmed_count,
           ranked_orders.preparing_count,
           ranked_orders.ready_count,
           ranked_orders.cancelled_count
         FROM ranked_orders
         WHERE ranked_orders.status_position <= $1::integer
       )
       SELECT
         active_orders.id::text AS id,
         active_orders.order_number::text AS order_number,
         active_orders.client_name,
         active_orders.fulfillment_type::text AS fulfillment_type,
         active_orders.delivery_address,
         active_orders.status::text AS status,
         active_orders.total_amount::text AS total_amount,
         active_orders.created_at::text AS created_at,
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
             WHERE order_items.order_id = active_orders.id
           ),
           '[]'
         ) AS items_json
       FROM active_orders
       ORDER BY active_orders.created_at DESC, active_orders.id DESC`,
      [ACTIVE_ORDERS_PER_SECTION_LIMIT],
    );

    return jsonResponse(
      {
        success: true,
        counts: {
          pending: Number(orders[0]?.pending_count ?? 0),
          confirmed: Number(orders[0]?.confirmed_count ?? 0),
          preparing: Number(orders[0]?.preparing_count ?? 0),
          ready: Number(orders[0]?.ready_count ?? 0),
          cancelled: Number(orders[0]?.cancelled_count ?? 0),
        },
        orders: orders.map((order) => ({
          id: order.id,
          orderNumber: order.order_number,
          clientName: order.client_name,
          fulfillmentType: order.fulfillment_type,
          deliveryAddress: order.delivery_address,
          items: parseOrderItems(order.items_json),
          totalAmount: order.total_amount,
          createdAt: order.created_at,
          status: order.status,
        })),
      },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë leximit të porosive për kuzhinierin:", error);
    return jsonResponse(
      { success: false, error: "Porositë nuk mund të ngarkoheshin." },
      500,
    );
  }
}

export async function PATCH(request: NextRequest) {
  const authorization = await authorizeChef(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("staff-order-updates:staff:minute", authorization.staff.id, 60, 60),
    rateLimitRule("staff-order-updates:staff:10min", authorization.staff.id, 300, 600),
    rateLimitRule("staff-order-updates:ip:minute", ip, 300, 60),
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
    Object.keys(body).length !== 2 ||
    !Object.hasOwn(body, "orderId") ||
    !Object.hasOwn(body, "status")
  ) {
    return jsonResponse(
      { success: false, error: "Dërgoni vetëm UUID-në e porosisë dhe statusin e ri." },
      400,
    );
  }

  const orderId = body.orderId;
  const nextStatus = body.status;
  if (
    typeof orderId !== "string" ||
    !UUID_PATTERN.test(orderId) ||
    !isNextOrderStatus(nextStatus)
  ) {
    return jsonResponse(
      { success: false, error: "UUID-ja e porosisë ose statusi është i pavlefshëm." },
      400,
    );
  }

  const expectedPreviousStatus = previousStatusByNext[nextStatus];

  try {
    let updatedOrder: UpdatedOrderRow | undefined;
    if (nextStatus === "confirmed") {
      const acceptanceResults = await executeQuery<InventoryAcceptanceRow>(
        "SELECT * FROM accept_chef_order_with_inventory($1::uuid)",
        [orderId],
      );
      const acceptance = acceptanceResults[0];

      if (!acceptance) {
        throw new Error("Përgjigjja e pranimit të porosisë është e pavlefshme.");
      }

      if (acceptance.outcome === "not_found") {
        return jsonResponse(
          { success: false, error: "Porosia nuk u gjet." },
          404,
        );
      }

      if (acceptance.outcome === "recipe_missing") {
        return jsonResponse(
          {
            success: false,
            error:
              "Porosia nuk mund të pranohet: mungojnë recetat për një ose më shumë pjata.",
          },
          409,
        );
      }

      if (acceptance.outcome === "insufficient_stock") {
        return jsonResponse(
          {
            success: false,
            error: `Stoku për ${acceptance.issue_ingredient_name} është i pamjaftueshëm. Nevojiten ${acceptance.required_quantity} ${acceptance.issue_ingredient_unit}; gjenden ${acceptance.available_quantity} ${acceptance.issue_ingredient_unit}.`,
          },
          409,
        );
      }

      if (acceptance.outcome === "unit_mismatch") {
        return jsonResponse(
          {
            success: false,
            error: `Porosia nuk mund të pranohet: receta për ${acceptance.issue_ingredient_name} përdor njësi matëse të papajtueshme me inventarin (${acceptance.issue_ingredient_unit}).`,
          },
          409,
        );
      }

      if (acceptance.outcome === "conflict") {
        return jsonResponse(
          {
            success: false,
            error: "Statusi i porosisë ka ndryshuar ose kalimi nuk lejohet.",
          },
          409,
        );
      }

      if (
        acceptance.outcome !== "accepted" ||
        !acceptance.updated_order_id ||
        !acceptance.updated_client_id ||
        !acceptance.updated_order_number ||
        !acceptance.updated_status
      ) {
        throw new Error("Përgjigjja e pranimit të porosisë është e pavlefshme.");
      }

      updatedOrder = {
        id: acceptance.updated_order_id,
        client_id: acceptance.updated_client_id,
        order_number: acceptance.updated_order_number,
        status: acceptance.updated_status,
      };
    } else {
      const updatedOrders = await executeQuery<UpdatedOrderRow>(
        `UPDATE orders
         SET status = $2::order_status,
             updated_at = NOW()
         WHERE id = $1::uuid
           AND status = $3::order_status
         RETURNING id::text AS id,
                   client_id::text AS client_id,
                   order_number::text AS order_number,
                   status::text AS status`,
        [orderId, nextStatus, expectedPreviousStatus],
      );
      updatedOrder = updatedOrders[0];
    }

    if (!updatedOrder) {
      const existingOrders = await executeQuery<{ id: string }>(
        "SELECT id::text AS id FROM orders WHERE id = $1::uuid LIMIT 1",
        [orderId],
      );

      if (!existingOrders[0]) {
        return jsonResponse(
          { success: false, error: "Porosia nuk u gjet." },
          404,
        );
      }

      return jsonResponse(
        {
          success: false,
          error: "Statusi i porosisë ka ndryshuar ose kalimi nuk lejohet.",
        },
        409,
      );
    }

    let notificationWarning: string | null = null;
    let pushResult: OrderPushResult | null = null;
    try {
      pushResult = await sendOrderStatusPush(
        updatedOrder.client_id,
        updatedOrder.id,
        updatedOrder.order_number,
        nextStatus,
      );
      if (pushResult.failed > 0) {
        notificationWarning =
          "Statusi u ruajt, por disa njoftime nuk u dërguan.";
      }
    } catch (error) {
      console.error(
        "Statusi u ruajt, por njoftimet e porosisë nuk u dërguan:",
        error,
      );
      notificationWarning =
        "Statusi u ruajt, por njoftimet nuk mund të dërgoheshin.";
    }

    return jsonResponse(
      {
        success: true,
        orderId: updatedOrder.id,
        status: updatedOrder.status,
        ...(pushResult ? { notifications: pushResult } : {}),
        ...(notificationWarning ? { notificationWarning } : {}),
      },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë ndryshimit të statusit të porosisë:", error);
    return jsonResponse(
      { success: false, error: "Statusi i porosisë nuk mund të ndryshohej." },
      500,
    );
  }
}
