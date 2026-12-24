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
  selected_date: string;
  selected_month: string;
  daily_completed_revenue: string;
  monthly_completed_revenue: string;
};

const RESTAURANT_TIME_ZONE = "Europe/Tirane";

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) {
    return false;
  }

  const parsedDate = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsedDate.getTime()) &&
    parsedDate.toISOString().slice(0, 10) === value
  );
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

  const date = request.nextUrl.searchParams.get("date");
  const month = request.nextUrl.searchParams.get("month");

  if (date !== null && !isValidCalendarDate(date)) {
    return jsonResponse(
      { success: false, error: "Data e zgjedhur nuk është e vlefshme." },
      400,
    );
  }

  if (
    month !== null &&
    (month.startsWith("0000") || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
  ) {
    return jsonResponse(
      { success: false, error: "Muaji i zgjedhur nuk është i vlefshëm." },
      400,
    );
  }

  try {
    const rows = await executeQuery<OwnerOverviewRow>(
      `WITH selected_periods AS (
         SELECT
           COALESCE(
             $1::date,
             (CURRENT_TIMESTAMP AT TIME ZONE '${RESTAURANT_TIME_ZONE}')::date
           ) AS selected_day,
           COALESCE(
             $2::date,
             date_trunc(
               'month',
               CURRENT_TIMESTAMP AT TIME ZONE '${RESTAURANT_TIME_ZONE}'
             )::date
           ) AS selected_month
       )
       SELECT
         COUNT(orders.id)::int AS total_orders,
         COUNT(orders.id) FILTER (
           WHERE status = 'pending'::order_status
         )::int AS pending_orders,
         COUNT(orders.id) FILTER (
           WHERE status = 'confirmed'::order_status
         )::int AS confirmed_orders,
         COUNT(orders.id) FILTER (
           WHERE status = 'preparing'::order_status
         )::int AS preparing_orders,
         COUNT(orders.id) FILTER (
           WHERE status = 'ready'::order_status
         )::int AS ready_orders,
         COUNT(orders.id) FILTER (
           WHERE status = 'completed'::order_status
         )::int AS completed_orders,
         COUNT(orders.id) FILTER (
           WHERE status = 'cancelled'::order_status
         )::int AS cancelled_orders,
         selected_periods.selected_day::text AS selected_date,
         to_char(selected_periods.selected_month, 'YYYY-MM') AS selected_month,
         COALESCE(
           SUM(total_amount) FILTER (
             WHERE status = 'completed'::order_status
               AND created_at >= (
                 selected_periods.selected_day::timestamp
                 AT TIME ZONE '${RESTAURANT_TIME_ZONE}'
               )
               AND created_at < (
                 (selected_periods.selected_day + 1)::timestamp
                 AT TIME ZONE '${RESTAURANT_TIME_ZONE}'
               )
           ),
           0
         )::text AS daily_completed_revenue,
         COALESCE(
           SUM(total_amount) FILTER (
             WHERE status = 'completed'::order_status
               AND created_at >= (
                 selected_periods.selected_month::timestamp
                 AT TIME ZONE '${RESTAURANT_TIME_ZONE}'
               )
               AND created_at < (
                 (selected_periods.selected_month + INTERVAL '1 month')
                 AT TIME ZONE '${RESTAURANT_TIME_ZONE}'
               )
           ),
           0
         )::text AS monthly_completed_revenue
       FROM selected_periods
       LEFT JOIN orders ON TRUE
       GROUP BY selected_periods.selected_day, selected_periods.selected_month`,
      [date, month === null ? null : `${month}-01`],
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
          selectedDate: overview.selected_date,
          selectedMonth: overview.selected_month,
          dailyCompletedRevenue: overview.daily_completed_revenue,
          monthlyCompletedRevenue: overview.monthly_completed_revenue,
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
