import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/orders/route";
import { GET as getMenu } from "@/app/api/menu/route";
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
const DISH_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const IDEMPOTENCY_KEY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SESSION_TOKEN = "test-session-token";
const DISH = { id: DISH_ID, name: "Test dish", price: "12.50" };
const MENU_DISH = {
  id: DISH_ID,
  slug: "test-dish",
  name: "Test dish",
  description: "Test description",
  price: "12.50",
  image_url: null,
  category_name: "Test category",
};

type StoredOrder = {
  id: string;
  clientId: string;
  idempotencyKey: string;
  requestHash: string;
  orderNumber: string;
  status: "pending";
  totalAmount: string;
};

type StoredOrderItem = {
  orderId: string;
  dishId: string;
  dishName: string;
  quantity: number;
  unitPrice: string;
};

type MockQuery = {
  text: string;
  params: readonly unknown[];
};

type ParallelLookupBarrier = {
  arrivals: number;
  promise: Promise<void>;
  release: () => void;
};

type PostResponseBody = {
  success: boolean;
  orderNumber?: string;
  error?: string;
};

const store: { orders: StoredOrder[]; items: StoredOrderItem[] } = {
  orders: [],
  items: [],
};

let nextOrderNumber = 1000;
let parallelLookupBarrier: ParallelLookupBarrier | null = null;
let dishIsActive = true;
let deactivateAfterDishLookup = false;
const dishLookupQueries: string[] = [];
const menuDishQueries: string[] = [];
const networkFetch = vi.fn((): never => {
  throw new Error("Network access is disabled in this test.");
});

const mockDatabase = {
  query: vi.fn((text: string, params: readonly unknown[]) => ({
    text,
    params,
  })),
  transaction: vi.fn(async (queries: MockQuery[]) => {
    const statement = queries[0];
    if (
      !statement ||
      !statement.text.includes("INSERT INTO orders") ||
      !statement.text.includes("INSERT INTO order_items") ||
      !statement.text.includes(
        "ON CONFLICT (client_id, idempotency_key)",
      ) ||
      !statement.text.includes("DO NOTHING") ||
      !statement.text.includes("FROM created_order") ||
      !statement.text.includes("AND is_active = TRUE")
    ) {
      throw new Error("Unexpected transaction in idempotency test.");
    }

    const [
      dishId,
      orderId,
      clientId,
      quantity,
      ,
      idempotencyKey,
      requestHash,
    ] = statement.params;

    if (
      typeof dishId !== "string" ||
      typeof orderId !== "string" ||
      typeof clientId !== "string" ||
      typeof quantity !== "number" ||
      typeof idempotencyKey !== "string" ||
      typeof requestHash !== "string"
    ) {
      throw new Error("Unexpected transaction parameters in idempotency test.");
    }

    if (!dishIsActive) {
      return [[]];
    }

    const existingOrder = store.orders.find(
      (order) =>
        order.clientId === clientId &&
        order.idempotencyKey === idempotencyKey,
    );
    if (existingOrder) {
      return [[]];
    }

    const orderNumber = String(nextOrderNumber++);
    const order: StoredOrder = {
      id: orderId,
      clientId,
      idempotencyKey,
      requestHash,
      orderNumber,
      status: "pending",
      totalAmount: (Number(DISH.price) * quantity).toFixed(2),
    };

    store.orders.push(order);
    store.items.push({
      orderId,
      dishId,
      dishName: DISH.name,
      quantity,
      unitPrice: DISH.price,
    });

    return [[{
      order_number: order.orderNumber,
      status: order.status,
      total_amount: order.totalAmount,
    }]];
  }),
};

function getStringParam(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Expected a string query parameter.");
  }
  return value;
}

function createRequest(quantity: number): NextRequest {
  return new NextRequest("http://localhost/api/orders", {
    method: "POST",
    headers: {
      cookie: `eco_restaurant_session=${SESSION_TOKEN}`,
      "content-type": "application/json",
      "Idempotency-Key": IDEMPOTENCY_KEY,
    },
    body: JSON.stringify({ dishId: DISH_ID, quantity }),
  });
}

async function getResponseBody(
  response: Response,
): Promise<PostResponseBody> {
  return (await response.json()) as PostResponseBody;
}

function enableParallelInitialLookups(): void {
  let release = (): void => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  parallelLookupBarrier = { arrivals: 0, promise, release };
}

beforeEach(() => {
  store.orders.length = 0;
  store.items.length = 0;
  nextOrderNumber = 1000;
  parallelLookupBarrier = null;
  dishIsActive = true;
  deactivateAfterDishLookup = false;
  dishLookupQueries.length = 0;
  menuDishQueries.length = 0;
  vi.stubGlobal("fetch", networkFetch);
  vi.mocked(enforceRateLimit).mockReset().mockResolvedValue(null);

  vi.mocked(getSessionToken).mockReturnValue(SESSION_TOKEN);
  vi.mocked(findAndRenewClientSession).mockResolvedValue({
    id: CLIENT_ID,
    first_name: "Test",
    last_name: "Client",
    email: "test@example.invalid",
    role: "client",
  });

  vi.mocked(executeQuery).mockImplementation(
    async (query: string, params: readonly unknown[] = []) => {
      if (query.includes("idempotency_key = $2::uuid")) {
        const clientId = getStringParam(params[0]);
        const idempotencyKey = getStringParam(params[1]);
        const existingOrder = store.orders.find(
          (order) =>
            order.clientId === clientId &&
            order.idempotencyKey === idempotencyKey,
        );
        const lookupResult = existingOrder
          ? [{
              order_number: existingOrder.orderNumber,
              status: existingOrder.status,
              total_amount: existingOrder.totalAmount,
              idempotency_request_hash: existingOrder.requestHash,
            }]
          : [];

        const barrier = parallelLookupBarrier;
        if (barrier && barrier.arrivals < 2) {
          barrier.arrivals += 1;
          if (barrier.arrivals === 2) {
            barrier.release();
          }
          await barrier.promise;
        }

        return lookupResult;
      }

      if (query.includes("SELECT DISTINCT name FROM food_categories")) {
        return [{ name: "Test category" }];
      }

      if (
        query.includes("FROM dishes") &&
        query.includes("INNER JOIN food_categories")
      ) {
        menuDishQueries.push(query);
        return dishIsActive ? [MENU_DISH] : [];
      }

      if (
        query.includes("FROM dishes") &&
        query.includes("price::text AS price")
      ) {
        dishLookupQueries.push(query);
        const isActiveDuringLookup = dishIsActive;
        if (deactivateAfterDishLookup) {
          dishIsActive = false;
          deactivateAfterDishLookup = false;
        }
        return isActiveDuringLookup ? [DISH] : [];
      }

      if (query.includes("SELECT delivery_enabled FROM restaurant_settings")) {
        return [{ delivery_enabled: true }];
      }

      throw new Error(`Unexpected query in idempotency test: ${query}`);
    },
  );
  vi.mocked(getDatabase).mockReturnValue(mockDatabase as never);
});

afterEach(() => {
  expect(networkFetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("POST /api/orders idempotency", () => {
  it("stops before order queries when the rate limiter returns 429", async () => {
    vi.mocked(enforceRateLimit).mockResolvedValueOnce(
      new Response(
        JSON.stringify({ success: false, error: "Rate limited." }),
        { status: 429, headers: { "Retry-After": "30" } },
      ) as never,
    );

    const response = await POST(createRequest(1));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(mockDatabase.transaction).not.toHaveBeenCalled();
    expect(store.orders).toHaveLength(0);
    expect(store.items).toHaveLength(0);
  });

  it("rejects an inactive dish before attempting to create an order", async () => {
    dishIsActive = false;

    const response = await POST(createRequest(1));

    expect(response.status).toBe(404);
    expect(dishLookupQueries[0]).toContain("AND is_active = TRUE");
    expect(mockDatabase.transaction).not.toHaveBeenCalled();
    expect(store.orders).toHaveLength(0);
    expect(store.items).toHaveLength(0);
  });

  it("does not create an order if a dish becomes inactive before the transaction", async () => {
    deactivateAfterDishLookup = true;

    const response = await POST(createRequest(1));
    const body = await getResponseBody(response);

    expect(dishLookupQueries[0]).toContain("AND is_active = TRUE");
    expect(mockDatabase.transaction).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(409);
    expect(body.success).toBe(false);
    expect(store.orders).toHaveLength(0);
    expect(store.items).toHaveLength(0);
  });

  it("replays the existing order for the same key and content", async () => {
    const firstResponse = await POST(createRequest(2));
    const firstBody = await getResponseBody(firstResponse);
    const retryResponse = await POST(createRequest(2));
    const retryBody = await getResponseBody(retryResponse);

    expect(firstResponse.status).toBe(201);
    expect(retryResponse.status).toBe(200);
    expect(retryBody.orderNumber).toBe(firstBody.orderNumber);
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(1);
    expect(store.items[0]?.quantity).toBe(2);
  });

  it("returns 409 and creates nothing extra when content changes", async () => {
    const firstResponse = await POST(createRequest(1));
    const conflictResponse = await POST(createRequest(2));
    const conflictBody = await getResponseBody(conflictResponse);

    expect(firstResponse.status).toBe(201);
    expect(conflictResponse.status).toBe(409);
    expect(conflictBody.success).toBe(false);
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(1);
    expect(store.items[0]?.quantity).toBe(1);
  });

  it("creates only one order and one item set for parallel requests", async () => {
    enableParallelInitialLookups();

    const responses = await Promise.all([
      POST(createRequest(3)),
      POST(createRequest(3)),
    ]);
    const bodies = await Promise.all(responses.map(getResponseBody));

    expect(responses.map((response) => response.status).sort()).toEqual([
      200,
      201,
    ]);
    expect(bodies[0]?.orderNumber).toBe(bodies[1]?.orderNumber);
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(1);
    expect(store.items[0]?.quantity).toBe(3);
    expect(mockDatabase.transaction).toHaveBeenCalledTimes(2);
  });
});

describe("GET /api/menu availability", () => {
  it("does not return inactive dishes", async () => {
    dishIsActive = false;

    const response = await getMenu(new NextRequest("http://localhost/api/menu"));
    const body = (await response.json()) as { dishes: unknown[] };

    expect(response.status).toBe(200);
    expect(body.dishes).toEqual([]);
    expect(menuDishQueries[0]).toContain("WHERE dishes.is_active = TRUE");
  });
});
