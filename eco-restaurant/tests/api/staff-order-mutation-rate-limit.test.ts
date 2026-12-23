import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GET,
  PATCH,
} from "@/app/api/staf/orders/route";
import { executeQuery } from "@/lib/db";
import {
  findAndRenewStaffSession,
  getStaffSessionToken,
} from "@/lib/client-session";
import { enforceRateLimit } from "@/lib/rate-limit";
import { sendOrderStatusPush } from "@/lib/web-push";

vi.mock("@/lib/db", () => ({
  executeQuery: vi.fn(),
}));

vi.mock("@/lib/client-session", () => ({
  findAndRenewStaffSession: vi.fn(),
  getStaffSessionToken: vi.fn(),
}));

vi.mock("@/lib/web-push", () => ({
  sendOrderStatusPush: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(async () => null),
  rateLimitRule: vi.fn(
    (
      scope: string,
      subject: string,
      capacity: number,
      windowSeconds: number,
    ) => ({
      scope,
      subject,
      capacity,
      refillPerSecond: capacity / windowSeconds,
    }),
  ),
}));

const STAFF_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORDER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  vi.mocked(executeQuery).mockReset().mockResolvedValue([]);
  vi.mocked(getStaffSessionToken).mockReturnValue("test-staff-session");
  vi.mocked(findAndRenewStaffSession).mockResolvedValue({
    id: STAFF_ID,
    first_name: "Test",
    last_name: "Chef",
    email: "chef@example.invalid",
    role: "chef",
    display_name: "Test Chef",
  });
  vi.mocked(enforceRateLimit).mockReset().mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("staff order rate limiting", () => {
  it("keeps the active-order polling GET outside the mutation limiter", async () => {
    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/orders"),
    );

    expect(response.status).toBe(200);
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it("returns exact counts for all displayed kitchen order sections", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        id: ORDER_ID,
        order_number: "1001",
        client_name: "Test Client",
        fulfillment_type: "standard",
        delivery_address: null,
        status: "pending",
        total_amount: "12.50",
        created_at: "2026-12-17T00:00:00.000Z",
        items_json: "[]",
        pending_count: "4",
        confirmed_count: "2",
        preparing_count: "1",
        ready_count: "3",
        cancelled_count: "0",
      },
    ]);

    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/orders"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.counts).toEqual({
      pending: 4,
      confirmed: 2,
      preparing: 1,
      ready: 3,
      cancelled: 0,
    });
    expect(executeQuery).toHaveBeenCalledWith(
      expect.stringContaining("'cancelled'::order_status"),
      [25],
    );
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it("includes cancelled orders in the chef polling response", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        id: ORDER_ID,
        order_number: "1002",
        client_name: "Test Client",
        fulfillment_type: "delivery",
        delivery_address: "15 Rruga e Testit",
        status: "cancelled",
        total_amount: "18.00",
        created_at: "2026-12-17T00:00:00.000Z",
        items_json: "[]",
        pending_count: "0",
        confirmed_count: "0",
        preparing_count: "0",
        ready_count: "0",
        cancelled_count: "1",
      },
    ]);

    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/orders"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.counts.cancelled).toBe(1);
    expect(body.orders[0]).toMatchObject({
      id: ORDER_ID,
      status: "cancelled",
      fulfillmentType: "delivery",
      deliveryAddress: "15 Rruga e Testit",
    });
    expect(vi.mocked(executeQuery).mock.calls[0]?.[0]).toContain(
      "orders.delivery_address",
    );
    expect(vi.mocked(executeQuery).mock.calls[0]?.[0]).not.toContain(
      "users.delivery_address",
    );
  });

  it("does not expose orders through the chef endpoint to owners", async () => {
    vi.mocked(findAndRenewStaffSession).mockResolvedValueOnce({
      id: STAFF_ID,
      first_name: "Test",
      last_name: "Owner",
      email: "owner@example.invalid",
      role: "owner",
      display_name: "Test Owner",
    });

    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/orders"),
    );

    expect(response.status).toBe(403);
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("stops a PATCH at 429 before any order database write", async () => {
    vi.mocked(enforceRateLimit).mockResolvedValueOnce(
      NextResponse.json(
        { success: false, error: "Rate limited." },
        { status: 429, headers: { "Retry-After": "30" } },
      ),
    );

    const response = await PATCH(
      new NextRequest("https://restaurant.example/api/staf/orders", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orderId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          status: "confirmed",
        }),
      }),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(enforceRateLimit).toHaveBeenCalledTimes(1);
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("uses the atomic inventory acceptance function before notifying the client", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        outcome: "accepted",
        updated_order_id: ORDER_ID,
        updated_client_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        updated_order_number: "1001",
        updated_status: "confirmed",
        issue_ingredient_name: null,
        issue_ingredient_unit: null,
        required_quantity: null,
        available_quantity: null,
      },
    ]);
    vi.mocked(sendOrderStatusPush).mockResolvedValueOnce({
      sent: 1,
      failed: 0,
      expired: 0,
    });

    const response = await PATCH(
      new NextRequest("https://restaurant.example/api/staf/orders", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: ORDER_ID, status: "confirmed" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(executeQuery).toHaveBeenCalledWith(
      "SELECT * FROM accept_chef_order_with_inventory($1::uuid)",
      [ORDER_ID],
    );
    expect(sendOrderStatusPush).toHaveBeenCalledOnce();
  });

  it("rejects acceptance without sending a notification when inventory is short", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        outcome: "insufficient_stock",
        updated_order_id: ORDER_ID,
        updated_client_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        updated_order_number: "1001",
        updated_status: "pending",
        issue_ingredient_name: "Flour",
        issue_ingredient_unit: "kg",
        required_quantity: "2.000",
        available_quantity: "1.000",
      },
    ]);

    const response = await PATCH(
      new NextRequest("https://restaurant.example/api/staf/orders", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: ORDER_ID, status: "confirmed" }),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toContain("Flour");
    expect(sendOrderStatusPush).not.toHaveBeenCalled();
    expect(executeQuery).toHaveBeenCalledOnce();
  });

  it("rejects acceptance when recipe and inventory units are incompatible", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        outcome: "unit_mismatch",
        updated_order_id: ORDER_ID,
        updated_client_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        updated_order_number: "1001",
        updated_status: "pending",
        issue_ingredient_name: "Flour",
        issue_ingredient_unit: "kg",
        required_quantity: null,
        available_quantity: null,
      },
    ]);

    const response = await PATCH(
      new NextRequest("https://restaurant.example/api/staf/orders", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderId: ORDER_ID, status: "confirmed" }),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.error).toContain("njësi matëse të papajtueshme");
    expect(sendOrderStatusPush).not.toHaveBeenCalled();
    expect(executeQuery).toHaveBeenCalledOnce();
  });
});
