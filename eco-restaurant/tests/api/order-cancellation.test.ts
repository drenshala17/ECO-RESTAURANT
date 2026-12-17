import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  GET as getClientOrderStatus,
  PATCH as cancelOrder,
} from "@/app/api/orders/route";
import { executeQuery, getDatabase } from "@/lib/db";
import {
  findAndRenewClientSession,
  getSessionToken,
} from "@/lib/client-session";
import { enforceRateLimit } from "@/lib/rate-limit";

vi.mock("@/lib/db", () => ({
  executeQuery: vi.fn(),
  getDatabase: vi.fn(),
}));

vi.mock("@/lib/client-session", () => ({
  findAndRenewClientSession: vi.fn(),
  getSessionToken: vi.fn(),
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

vi.mock("@neondatabase/serverless", () => {
  throw new Error("Vitest must never load the Neon client.");
});

const CLIENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_CLIENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORDER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SESSION_TOKEN = "test-client-session";

type OrderStatus = "pending" | "confirmed" | "cancelled";
type MockQuery = { text: string; params: readonly unknown[] };
type OrderState = {
  id: string;
  clientId: string;
  status: OrderStatus;
  ageMs: number;
};

let order: OrderState | null;
let lockTail: Promise<void>;

async function withOrderLock<T>(callback: () => T | Promise<T>): Promise<T> {
  const previous = lockTail;
  let release = () => {};
  lockTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await callback();
  } finally {
    release();
  }
}

const mockDatabase = {
  query: vi.fn((text: string, params: readonly unknown[]) => ({ text, params })),
  transaction: vi.fn(async (queries: MockQuery[]) => {
    const statement = queries[0];
    if (
      !statement ||
      !statement.text.includes("FOR UPDATE") ||
      !statement.text.includes("clock_timestamp()") ||
      !statement.text.includes("INTERVAL '20 seconds'") ||
      !statement.text.includes("order_to_lock.status = 'pending'") ||
      !statement.text.includes("SET status = 'cancelled'")
    ) {
      throw new Error("Cancellation query must lock and conditionally update the order.");
    }

    const [orderId, clientId] = statement.params;
    return withOrderLock(() => {
      if (!order || order.id !== orderId) {
        return [[{
          outcome: "not_found",
          order_id: null,
          current_status: null,
        }]];
      }

      if (order.clientId !== clientId) {
        return [[{
          outcome: "forbidden",
          order_id: order.id,
          current_status: order.status,
        }]];
      }

      if (order.status === "cancelled") {
        return [[{
          outcome: "cancelled",
          order_id: order.id,
          current_status: order.status,
        }]];
      }

      if (order.status !== "pending") {
        return [[{
          outcome: "not_pending",
          order_id: order.id,
          current_status: order.status,
        }]];
      }

      if (order.ageMs >= 20_000) {
        return [[{
          outcome: "expired",
          order_id: order.id,
          current_status: order.status,
        }]];
      }

      order.status = "cancelled";
      return [[{
        outcome: "cancelled",
        order_id: order.id,
        current_status: order.status,
      }]];
    });
  }),
};

function createRequest(orderId = ORDER_ID): NextRequest {
  return new NextRequest("http://localhost/api/orders", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId }),
  });
}

async function getBody(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

async function simulateChefAcceptance(): Promise<boolean> {
  return withOrderLock(() => {
    if (!order || order.status !== "pending") {
      return false;
    }
    order.status = "confirmed";
    return true;
  });
}

describe("PATCH /api/orders cancellation", () => {
  beforeEach(() => {
    order = {
      id: ORDER_ID,
      clientId: CLIENT_ID,
      status: "pending",
      ageMs: 1_000,
    };
    lockTail = Promise.resolve();
    vi.mocked(executeQuery).mockReset();
    vi.mocked(getDatabase).mockReturnValue(mockDatabase as never);
    mockDatabase.transaction.mockClear();
    vi.mocked(getSessionToken).mockReturnValue(SESSION_TOKEN);
    vi.mocked(findAndRenewClientSession).mockResolvedValue({
      id: CLIENT_ID,
      first_name: "Test",
      last_name: "Client",
      email: "test@example.invalid",
      role: "client",
    });
    vi.mocked(enforceRateLimit).mockReset().mockResolvedValue(null);
  });

  it("cancels a pending order inside the 20-second window", async () => {
    const response = await cancelOrder(createRequest());
    const body = await getBody(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      orderId: ORDER_ID,
      status: "cancelled",
    });
    expect(order?.status).toBe("cancelled");
  });

  it("returns the current status for an order owned by the client", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      { id: ORDER_ID, status: "confirmed" },
    ]);

    const response = await getClientOrderStatus(
      new NextRequest(
        `http://localhost/api/orders?orderId=${ORDER_ID}`,
      ),
    );
    const body = await getBody(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      order: { orderId: ORDER_ID, status: "confirmed" },
    });
    expect(executeQuery).toHaveBeenCalledWith(
      expect.stringContaining("AND client_id = $2::uuid"),
      [ORDER_ID, CLIENT_ID],
    );
  });

  it("does not return status for an order owned by another client", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([]);

    const response = await getClientOrderStatus(
      new NextRequest(
        `http://localhost/api/orders?orderId=${ORDER_ID}`,
      ),
    );
    const body = await getBody(response);

    expect(response.status).toBe(404);
    expect(body).not.toHaveProperty("order");
  });

  it("returns success when the client retries a completed cancellation", async () => {
    if (order) {
      order.status = "cancelled";
    }

    const response = await cancelOrder(createRequest());
    const body = await getBody(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      success: true,
      orderId: ORDER_ID,
      status: "cancelled",
    });
    expect(order?.status).toBe("cancelled");
  });

  it("rejects cancellation after the database-time deadline", async () => {
    if (order) {
      order.ageMs = 20_000;
    }

    const response = await cancelOrder(createRequest());
    const body = await getBody(response);

    expect(response.status).toBe(409);
    expect(body.status).toBe("pending");
    expect(order?.status).toBe("pending");
  });

  it("rejects cancellation after the chef has accepted the order", async () => {
    if (order) {
      order.status = "confirmed";
    }

    const response = await cancelOrder(createRequest());
    const body = await getBody(response);

    expect(response.status).toBe(409);
    expect(body.status).toBe("confirmed");
    expect(order?.status).toBe("confirmed");
  });

  it("does not reveal or cancel another client's order", async () => {
    vi.mocked(findAndRenewClientSession).mockResolvedValue({
      id: OTHER_CLIENT_ID,
      first_name: "Other",
      last_name: "Client",
      email: "other@example.invalid",
      role: "client",
    });

    const response = await cancelOrder(createRequest());
    const body = await getBody(response);

    expect(response.status).toBe(404);
    expect(body).not.toHaveProperty("status");
    expect(order?.status).toBe("pending");
  });

  it("serializes a cancellation racing with chef acceptance", async () => {
    const cancellationPromise = cancelOrder(createRequest());
    const acceptancePromise = simulateChefAcceptance();
    const [response, accepted] = await Promise.all([
      cancellationPromise,
      acceptancePromise,
    ]);

    if (accepted) {
      expect(response.status).toBe(409);
      expect(order?.status).toBe("confirmed");
    } else {
      expect(response.status).toBe(200);
      expect(order?.status).toBe("cancelled");
    }
    expect(["confirmed", "cancelled"]).toContain(order?.status);
  });
});
