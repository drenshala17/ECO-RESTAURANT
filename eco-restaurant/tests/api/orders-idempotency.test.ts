import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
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
const SECOND_DISH_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const MISSING_DISH_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const IDEMPOTENCY_KEY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SESSION_TOKEN = "test-session-token";
const DISH = { id: DISH_ID, name: "Test dish", price: "12.50" };
const SECOND_DISH = {
  id: SECOND_DISH_ID,
  name: "Second test dish",
  price: "3.25",
};
const DISHES = new Map([
  [DISH_ID, DISH],
  [SECOND_DISH_ID, SECOND_DISH],
]);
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
  deliveryAddress: string | null;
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
  orderId?: string;
  orderNumber?: string;
  totalAmount?: string;
  cancellationRemainingMs?: number;
  error?: string;
};

type TestDish = {
  id: string;
  name: string;
  price: string;
};

const store: {
  orders: StoredOrder[];
  items: StoredOrderItem[];
  profileDeliveryAddress: string | null;
} = {
  orders: [],
  items: [],
  profileDeliveryAddress: null,
};

let nextOrderNumber = 1000;
let parallelLookupBarrier: ParallelLookupBarrier | null = null;
let dishIsActive = true;
let inactiveDishIds = new Set<string>();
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
      !statement.text.includes("delivery_address") ||
      !statement.text.includes("UPDATE users") ||
      !statement.text.includes("INSERT INTO order_items") ||
      !statement.text.includes("FROM jsonb_array_elements($1::jsonb)") ||
      !statement.text.includes("selected_dishes") ||
      !statement.text.includes("created_items") ||
      !statement.text.includes(
        "ON CONFLICT (client_id, idempotency_key)",
      ) ||
      !statement.text.includes("DO NOTHING") ||
      !statement.text.includes("dishes.is_active = TRUE")
    ) {
      throw new Error("Unexpected transaction in idempotency test.");
    }

    const [
      serializedItems,
      orderId,
      clientId,
      fulfillmentType,
      idempotencyKey,
      requestHash,
      deliveryAddress,
    ] = statement.params;
    const requestedItems: unknown = JSON.parse(String(serializedItems));

    if (
      !Array.isArray(requestedItems) ||
      !requestedItems.every(
        (item) =>
          typeof item === "object" &&
          item !== null &&
          "dishId" in item &&
          typeof item.dishId === "string" &&
          "quantity" in item &&
          typeof item.quantity === "number",
      ) ||
      typeof orderId !== "string" ||
      typeof clientId !== "string" ||
      typeof fulfillmentType !== "string" ||
      typeof idempotencyKey !== "string" ||
      typeof requestHash !== "string" ||
      (deliveryAddress !== null && typeof deliveryAddress !== "string")
    ) {
      throw new Error("Unexpected transaction parameters in idempotency test.");
    }

    const transactionDishes = requestedItems.map((item) =>
      DISHES.get(item.dishId),
    );
    if (
      !dishIsActive ||
      transactionDishes.some(
        (dish, index) =>
          !dish ||
          inactiveDishIds.has(requestedItems[index]?.dishId ?? ""),
      )
    ) {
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
      totalAmount: requestedItems
        .reduce(
          (total, item, index) =>
            total +
            Number(transactionDishes[index]?.price) * item.quantity,
          0,
        )
        .toFixed(2),
      deliveryAddress:
        fulfillmentType === "delivery" ? String(deliveryAddress) : null,
    };

    store.orders.push(order);
    if (fulfillmentType === "delivery") {
      store.profileDeliveryAddress = String(deliveryAddress);
    }
    store.items.push(
      ...requestedItems.map((item, index) => {
        const dish = transactionDishes[index];
        if (!dish) {
          throw new Error("Transaction allowed a missing dish.");
        }

        return {
          orderId,
          dishId: dish.id,
          dishName: dish.name,
          quantity: item.quantity,
          unitPrice: dish.price,
        };
      }),
    );

    return [[{
      order_id: order.id,
      order_number: order.orderNumber,
      status: order.status,
      total_amount: order.totalAmount,
      cancellation_remaining_ms: "20000",
      created_item_count: requestedItems.length,
    }]];
  }),
};

function getStringParam(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Expected a string query parameter.");
  }
  return value;
}

function createRequest(
  items: unknown,
  fulfillmentType: "standard" | "delivery" = "standard",
  deliveryAddress?: string,
  idempotencyKey = IDEMPOTENCY_KEY,
): NextRequest {
  return new NextRequest("http://localhost/api/orders", {
    method: "POST",
    headers: {
      cookie: `eco_restaurant_session=${SESSION_TOKEN}`,
      "content-type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      items,
      fulfillmentType,
      ...(deliveryAddress === undefined ? {} : { deliveryAddress }),
    }),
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
  store.profileDeliveryAddress = null;
  nextOrderNumber = 1000;
  parallelLookupBarrier = null;
  dishIsActive = true;
  inactiveDishIds = new Set();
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
              id: existingOrder.id,
              order_number: existingOrder.orderNumber,
              status: existingOrder.status,
              total_amount: existingOrder.totalAmount,
              idempotency_request_hash: existingOrder.requestHash,
              cancellation_remaining_ms: "20000",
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
        return dishIsActive && inactiveDishIds.size === 0 ? [MENU_DISH] : [];
      }

      if (
        query.includes("FROM dishes") &&
        query.includes("price::text AS price")
      ) {
        dishLookupQueries.push(query);
        const ids = params[0];
        if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
          throw new Error("Expected requested dish IDs as an array.");
        }

        const rows = ids
          .map((id) => DISHES.get(id.toLowerCase()))
          .filter(
            (dish): dish is TestDish =>
              Boolean(
                dish &&
                  dishIsActive &&
                  !inactiveDishIds.has(dish.id.toLowerCase()),
              ),
          );
        if (deactivateAfterDishLookup) {
          dishIsActive = false;
          deactivateAfterDishLookup = false;
        }
        return rows;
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

describe("POST /api/orders cart and idempotency", () => {
  it("replays a committed legacy single-item order using the same key", async () => {
    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          dishId: DISH_ID,
          quantity: 2,
          fulfillmentType: "standard",
        }),
      )
      .digest("hex");
    store.orders.push({
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      clientId: CLIENT_ID,
      idempotencyKey: IDEMPOTENCY_KEY,
      requestHash,
      orderNumber: "900",
      status: "pending",
      totalAmount: "25.00",
      deliveryAddress: null,
    });
    store.items.push({
      orderId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      dishId: DISH_ID,
      dishName: DISH.name,
      quantity: 2,
      unitPrice: DISH.price,
    });

    const response = await POST(
      createRequest([{ dishId: DISH_ID, quantity: 2 }]),
    );
    const body = await getResponseBody(response);

    expect(response.status).toBe(200);
    expect(body.orderNumber).toBe("900");
    expect(body.totalAmount).toBe("25.00");
    expect(mockDatabase.transaction).not.toHaveBeenCalled();
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(1);
  });

  it("does not accept a legacy key for different single-item content", async () => {
    const requestHash = createHash("sha256")
      .update(
        JSON.stringify({
          dishId: DISH_ID,
          quantity: 2,
          fulfillmentType: "standard",
        }),
      )
      .digest("hex");
    store.orders.push({
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      clientId: CLIENT_ID,
      idempotencyKey: IDEMPOTENCY_KEY,
      requestHash,
      orderNumber: "900",
      status: "pending",
      totalAmount: "25.00",
      deliveryAddress: null,
    });

    const response = await POST(
      createRequest([{ dishId: DISH_ID, quantity: 1 }]),
    );
    const body = await getResponseBody(response);

    expect(response.status).toBe(409);
    expect(body.success).toBe(false);
    expect(mockDatabase.transaction).not.toHaveBeenCalled();
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(0);
  });

  it("returns 429 before creating an order when rate limited", async () => {
    vi.mocked(enforceRateLimit).mockResolvedValue(
      NextResponse.json(
        { success: false, error: "Too many requests." },
        {
          status: 429,
          headers: {
            "Retry-After": "30",
            "Cache-Control": "no-store",
          },
        },
      ),
    );

    const response = await POST(
      createRequest([{ dishId: DISH_ID, quantity: 1 }]),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mockDatabase.transaction).not.toHaveBeenCalled();
    expect(store.orders).toHaveLength(0);
    expect(store.items).toHaveLength(0);
  });

  it("creates a single-item order with the server-side price", async () => {
    const response = await POST(
      createRequest([{ dishId: DISH_ID, quantity: 2 }]),
    );
    const body = await getResponseBody(response);

    expect(response.status).toBe(201);
    expect(body.totalAmount).toBe("25.00");
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(1);
    expect(store.items[0]?.unitPrice).toBe(DISH.price);
    expect(store.items[0]?.quantity).toBe(2);
    expect(store.orders[0]?.deliveryAddress).toBeNull();
    expect(store.profileDeliveryAddress).toBeNull();
  });

  it("requires a valid address for delivery orders", async () => {
    const missingAddress = await POST(
      createRequest([{ dishId: DISH_ID, quantity: 1 }], "delivery"),
    );
    const blankAddress = await POST(
      createRequest([{ dishId: DISH_ID, quantity: 1 }], "delivery", "   "),
    );
    const longAddress = await POST(
      createRequest([{ dishId: DISH_ID, quantity: 1 }], "delivery", "a".repeat(501)),
    );

    expect(missingAddress.status).toBe(400);
    expect(blankAddress.status).toBe(400);
    expect(longAddress.status).toBe(400);
    expect(mockDatabase.transaction).not.toHaveBeenCalled();
    expect(store.orders).toHaveLength(0);
  });

  it("saves a delivery address on the profile and as an order snapshot", async () => {
    const response = await POST(
      createRequest(
        [{ dishId: DISH_ID, quantity: 1 }],
        "delivery",
        "  15 Rruga e Testit  ",
      ),
    );

    expect(response.status).toBe(201);
    expect(store.profileDeliveryAddress).toBe("15 Rruga e Testit");
    expect(store.orders[0]?.deliveryAddress).toBe("15 Rruga e Testit");
    expect(mockDatabase.transaction.mock.calls[0]?.[0][0]?.params[6]).toBe(
      "15 Rruga e Testit",
    );
  });

  it("allows Pickup without an address and leaves the saved profile address intact", async () => {
    store.profileDeliveryAddress = "15 Rruga e Testit";

    const response = await POST(
      createRequest([{ dishId: DISH_ID, quantity: 1 }]),
    );

    expect(response.status).toBe(201);
    expect(store.profileDeliveryAddress).toBe("15 Rruga e Testit");
    expect(store.orders[0]?.deliveryAddress).toBeNull();
  });

  it("keeps earlier order address snapshots when the profile address changes", async () => {
    const firstResponse = await POST(
      createRequest(
        [{ dishId: DISH_ID, quantity: 1 }],
        "delivery",
        "15 Rruga e Vjetër",
      ),
    );
    const secondResponse = await POST(
      createRequest(
        [{ dishId: DISH_ID, quantity: 1 }],
        "delivery",
        "22 Rruga e Re",
        "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      ),
    );

    expect(firstResponse.status).toBe(201);
    expect(secondResponse.status).toBe(201);
    expect(store.profileDeliveryAddress).toBe("22 Rruga e Re");
    expect(store.orders.map((order) => order.deliveryAddress)).toEqual([
      "15 Rruga e Vjetër",
      "22 Rruga e Re",
    ]);
  });

  it("creates multiple distinct order items in one order and totals them", async () => {
    const response = await POST(
      createRequest([
        { dishId: DISH_ID, quantity: 2 },
        { dishId: SECOND_DISH_ID, quantity: 1 },
      ]),
    );
    const body = await getResponseBody(response);

    expect(response.status).toBe(201);
    expect(body.totalAmount).toBe("28.25");
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(2);
    expect(store.items.map((item) => item.quantity)).toEqual([2, 1]);
    expect(store.items.map((item) => item.unitPrice)).toEqual([
      DISH.price,
      SECOND_DISH.price,
    ]);
  });

  it("rejects an inactive or missing dish without a partial order", async () => {
    inactiveDishIds.add(SECOND_DISH_ID);

    const response = await POST(
      createRequest([
        { dishId: DISH_ID, quantity: 1 },
        { dishId: SECOND_DISH_ID, quantity: 1 },
      ]),
    );

    expect(response.status).toBe(404);
    expect(mockDatabase.transaction).not.toHaveBeenCalled();
    expect(store.orders).toHaveLength(0);
    expect(store.items).toHaveLength(0);

    inactiveDishIds.clear();
    const missingResponse = await POST(
      createRequest([
        { dishId: DISH_ID, quantity: 1 },
        { dishId: MISSING_DISH_ID, quantity: 1 },
      ]),
    );
    expect(missingResponse.status).toBe(404);
    expect(store.orders).toHaveLength(0);
    expect(store.items).toHaveLength(0);
  });

  it("rejects invalid quantities, duplicate dishes, and client-supplied prices", async () => {
    const invalidQuantities: unknown[][] = [
      [{ dishId: DISH_ID, quantity: 0 }],
      [{ dishId: DISH_ID, quantity: 101 }],
      [{ dishId: DISH_ID, quantity: 1.5 }],
    ];

    for (const items of invalidQuantities) {
      const response = await POST(createRequest(items));
      expect(response.status).toBe(400);
    }

    const duplicateResponse = await POST(
      createRequest([
        { dishId: DISH_ID, quantity: 1 },
        { dishId: DISH_ID.toUpperCase(), quantity: 2 },
      ]),
    );
    expect(duplicateResponse.status).toBe(400);

    const priceResponse = await POST(
      new NextRequest("http://localhost/api/orders", {
        method: "POST",
        headers: {
          cookie: `eco_restaurant_session=${SESSION_TOKEN}`,
          "content-type": "application/json",
          "Idempotency-Key": IDEMPOTENCY_KEY,
        },
        body: JSON.stringify({
          items: [{ dishId: DISH_ID, quantity: 1, price: 0.01 }],
        }),
      }),
    );
    expect(priceResponse.status).toBe(400);
    expect(mockDatabase.transaction).not.toHaveBeenCalled();
    expect(store.orders).toHaveLength(0);
    expect(store.items).toHaveLength(0);
  });

  it("replays reordered multi-item requests with one idempotency key", async () => {
    const firstResponse = await POST(
      createRequest([
        { dishId: DISH_ID, quantity: 2 },
        { dishId: SECOND_DISH_ID, quantity: 1 },
      ]),
    );
    const firstBody = await getResponseBody(firstResponse);
    const retryResponse = await POST(
      createRequest([
        { dishId: SECOND_DISH_ID, quantity: 1 },
        { dishId: DISH_ID, quantity: 2 },
      ]),
    );
    const retryBody = await getResponseBody(retryResponse);

    expect(firstResponse.status).toBe(201);
    expect(retryResponse.status).toBe(200);
    expect(retryBody.orderNumber).toBe(firstBody.orderNumber);
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(2);
  });

  it("returns 409 when the same key is reused for different cart content", async () => {
    const firstResponse = await POST(
      createRequest([
        { dishId: DISH_ID, quantity: 1 },
        { dishId: SECOND_DISH_ID, quantity: 1 },
      ]),
    );
    const conflictResponse = await POST(
      createRequest([
        { dishId: DISH_ID, quantity: 2 },
        { dishId: SECOND_DISH_ID, quantity: 1 },
      ]),
    );
    const conflictBody = await getResponseBody(conflictResponse);

    expect(firstResponse.status).toBe(201);
    expect(conflictResponse.status).toBe(409);
    expect(conflictBody.success).toBe(false);
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(2);
  });

  it("does not create any order if a dish becomes inactive before transaction", async () => {
    deactivateAfterDishLookup = true;

    const response = await POST(
      createRequest([
        { dishId: DISH_ID, quantity: 1 },
        { dishId: SECOND_DISH_ID, quantity: 1 },
      ]),
    );
    const body = await getResponseBody(response);

    expect(response.status).toBe(409);
    expect(body.success).toBe(false);
    expect(mockDatabase.transaction).toHaveBeenCalledTimes(1);
    expect(store.orders).toHaveLength(0);
    expect(store.items).toHaveLength(0);
  });

  it("creates only one multi-item order for parallel requests with the same key", async () => {
    enableParallelInitialLookups();

    const items = [
      { dishId: DISH_ID, quantity: 3 },
      { dishId: SECOND_DISH_ID, quantity: 2 },
    ];
    const responses = await Promise.all([
      POST(createRequest(items)),
      POST(createRequest(items)),
    ]);
    const bodies = await Promise.all(responses.map(getResponseBody));

    expect(responses.map((response) => response.status).sort()).toEqual([
      200,
      201,
    ]);
    expect(bodies[0]?.orderNumber).toBe(bodies[1]?.orderNumber);
    expect(store.orders).toHaveLength(1);
    expect(store.items).toHaveLength(2);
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
