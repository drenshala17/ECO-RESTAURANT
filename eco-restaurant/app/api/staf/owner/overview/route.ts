import { NextResponse, type NextRequest } from "next/server";
import { getStaffSession } from "@/lib/client-session";
import { executeQuery } from "@/lib/db";

type OwnerOverviewRow = {
  total_orders: number;
  pending_orders: number;
  confirmed_orders: number;
  preparing_orders: number;
  ready_orders: number;
  completed_orders: number;
  cancelled_orders: number;
  completed_revenue: string;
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

  try {
    const rows = await executeQuery<OwnerOverviewRow>(
      `SELECT
         COUNT(*)::int AS total_orders,
         COUNT(*) FILTER (
           WHERE status = 'pending'::order_status
         )::int AS pending_orders,
         COUNT(*) FILTER (
           WHERE status = 'confirmed'::order_status
         )::int AS confirmed_orders,
         COUNT(*) FILTER (
           WHERE status = 'preparing'::order_status
         )::int AS preparing_orders,
         COUNT(*) FILTER (
           WHERE status = 'ready'::order_status
         )::int AS ready_orders,
         COUNT(*) FILTER (
           WHERE status = 'completed'::order_status
         )::int AS completed_orders,
         COUNT(*) FILTER (
           WHERE status = 'cancelled'::order_status
         )::int AS cancelled_orders,
         COALESCE(
           SUM(total_amount) FILTER (
             WHERE status = 'completed'::order_status
           ),
           0
         )::text AS completed_revenue
       FROM orders`,
    );
    const overview = rows[0];

    if (!overview) {
      throw new Error("Statistikat e porosive nuk u kthyen nga databaza.");
    }

    return jsonResponse(
      {
        success: true,
        statistics: {
          totalOrders: overview.total_orders,
          pendingOrders: overview.pending_orders,
          confirmedOrders: overview.confirmed_orders,
          preparingOrders: overview.preparing_orders,
          readyOrders: overview.ready_orders,
          completedOrders: overview.completed_orders,
          cancelledOrders: overview.cancelled_orders,
          completedRevenue: overview.completed_revenue,
        },
      },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë leximit të statistikave të pronarit:", error);
    return jsonResponse(
      { success: false, error: "Statistikat nuk mund të ngarkoheshin." },
      500,
    );
  }
}
