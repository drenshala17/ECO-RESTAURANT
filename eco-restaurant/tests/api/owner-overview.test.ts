import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/staf/owner/overview/route";
import { executeQuery } from "@/lib/db";
import { getStaffSession } from "@/lib/client-session";

vi.mock("@/lib/db", () => ({
  executeQuery: vi.fn(),
}));

vi.mock("@/lib/client-session", () => ({
  getStaffSession: vi.fn(),
}));

const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

beforeEach(() => {
  vi.mocked(executeQuery).mockReset().mockResolvedValue([]);
  vi.mocked(getStaffSession).mockReset().mockResolvedValue({
    id: OWNER_ID,
    first_name: "Test",
    last_name: "Owner",
    email: "owner@example.invalid",
    role: "owner",
    display_name: "Test Owner",
  });
});

describe("GET /api/staf/owner/overview", () => {
  it("returns order counts and completed revenue for the requested periods", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        total_orders: 12,
        pending_orders: 1,
        confirmed_orders: 2,
        preparing_orders: 3,
        ready_orders: 1,
        completed_orders: 4,
        cancelled_orders: 1,
        selected_date: "2026-12-17",
        selected_month: "2026-11",
        daily_completed_revenue: "25.50",
        monthly_completed_revenue: "415.75",
      },
    ]);

    const request = new NextRequest(
      "https://restaurant.example/api/staf/owner/overview?date=2026-12-17&month=2026-11",
    );
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(getStaffSession).toHaveBeenCalledWith(request, ["owner"]);
    expect(body.statistics).toEqual({
      totalOrders: 12,
      pendingOrders: 1,
      confirmedOrders: 2,
      preparingOrders: 3,
      readyOrders: 1,
      completedOrders: 4,
      cancelledOrders: 1,
      selectedDate: "2026-12-17",
      selectedMonth: "2026-11",
      dailyCompletedRevenue: "25.50",
      monthlyCompletedRevenue: "415.75",
    });

    const [query, parameters] = vi.mocked(executeQuery).mock.calls[0] ?? [];
    expect(query).toContain("status = 'completed'::order_status");
    expect(query).toContain("AT TIME ZONE 'Europe/Tirane'");
    expect(query).toContain("selected_periods.selected_day + 1");
    expect(query).toContain("selected_periods.selected_month + INTERVAL '1 month'");
    expect(parameters).toEqual(["2026-12-17", "2026-11-01"]);
  });

  it("uses the restaurant's current day and month when no periods are requested", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        total_orders: 0,
        pending_orders: 0,
        confirmed_orders: 0,
        preparing_orders: 0,
        ready_orders: 0,
        completed_orders: 0,
        cancelled_orders: 0,
        selected_date: "2026-12-23",
        selected_month: "2026-12",
        daily_completed_revenue: "0",
        monthly_completed_revenue: "0",
      },
    ]);

    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/owner/overview"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.statistics.selectedDate).toBe("2026-12-23");
    expect(body.statistics.selectedMonth).toBe("2026-12");
    expect(vi.mocked(executeQuery).mock.calls[0]?.[1]).toEqual([null, null]);
    expect(vi.mocked(executeQuery).mock.calls[0]?.[0]).toContain(
      "CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Tirane'",
    );
  });

  it("rejects invalid date selections before querying the database", async () => {
    const response = await GET(
      new NextRequest(
        "https://restaurant.example/api/staf/owner/overview?date=2026-02-30",
      ),
    );

    expect(response.status).toBe(400);
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("denies non-owner sessions before querying statistics", async () => {
    vi.mocked(getStaffSession).mockResolvedValueOnce(null);

    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/owner/overview"),
    );

    expect(response.status).toBe(401);
    expect(executeQuery).not.toHaveBeenCalled();
  });
});
