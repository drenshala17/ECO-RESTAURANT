import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/staf/owner/orders/route";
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

describe("GET /api/staf/owner/orders", () => {
  it("returns delivery snapshots, excludes pickup addresses, and tolerates old null addresses", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        order_number: "1001",
        client_name: "Delivery Client",
        fulfillment_type: "delivery",
        delivery_address: "15 Rruga e Testit",
        status: "pending",
        total_amount: "12.50",
        created_at: "2026-12-17T00:00:00.000Z",
        items_json: "[]",
      },
      {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        order_number: "1002",
        client_name: "Pickup Client",
        fulfillment_type: "standard",
        delivery_address: null,
        status: "ready",
        total_amount: "10.00",
        created_at: "2026-12-17T00:00:00.000Z",
        items_json: "[]",
      },
      {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        order_number: "1003",
        client_name: "Legacy Delivery Client",
        fulfillment_type: "delivery",
        delivery_address: null,
        status: "completed",
        total_amount: "8.00",
        created_at: "2026-12-17T00:00:00.000Z",
        items_json: "[]",
      },
    ]);

    const request = new NextRequest(
      "https://restaurant.example/api/staf/owner/orders",
    );
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(getStaffSession).toHaveBeenCalledWith(request, ["owner"]);
    expect(body.orders).toEqual([
      expect.objectContaining({
        fulfillmentType: "delivery",
        deliveryAddress: "15 Rruga e Testit",
      }),
      expect.objectContaining({
        fulfillmentType: "standard",
        deliveryAddress: null,
      }),
      expect.objectContaining({
        fulfillmentType: "delivery",
        deliveryAddress: null,
      }),
    ]);
    expect(vi.mocked(executeQuery).mock.calls[0]?.[0]).toContain(
      "orders.delivery_address",
    );
    expect(vi.mocked(executeQuery).mock.calls[0]?.[0]).not.toContain(
      "users.delivery_address",
    );
  });

  it("denies non-owner sessions before querying orders", async () => {
    vi.mocked(getStaffSession).mockResolvedValueOnce(null);

    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/owner/orders"),
    );

    expect(response.status).toBe(401);
    expect(executeQuery).not.toHaveBeenCalled();
  });
});
