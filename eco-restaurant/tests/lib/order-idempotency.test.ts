import { describe, expect, it, vi } from "vitest";
import { getPendingOrderRequest } from "@/lib/order-idempotency";

const items = [
  { dishId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", quantity: 2 },
];
const fingerprint = JSON.stringify({
  items,
  fulfillmentType: "standard",
});

describe("getPendingOrderRequest", () => {
  it("reuses the key from a pending legacy single-item fingerprint", () => {
    const storedRequest = {
      fingerprint: JSON.stringify({
        dishId: items[0]!.dishId,
        quantity: 2,
        fulfillmentType: "standard",
      }),
      idempotencyKey: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    };
    const createIdempotencyKey = vi.fn(() => "dddddddd-dddd-4ddd-8ddd-dddddddddddd");

    const request = getPendingOrderRequest(
      fingerprint,
      null,
      storedRequest,
      items,
      "standard",
      createIdempotencyKey,
    );

    expect(request).toEqual({
      fingerprint,
      idempotencyKey: storedRequest.idempotencyKey,
    });
    expect(createIdempotencyKey).not.toHaveBeenCalled();
  });

  it("creates a fresh key when the pending legacy content differs", () => {
    const createIdempotencyKey = vi.fn(
      () => "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    );
    const storedRequest = {
      fingerprint: JSON.stringify({
        dishId: items[0]!.dishId,
        quantity: 1,
        fulfillmentType: "standard",
      }),
      idempotencyKey: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    };

    const request = getPendingOrderRequest(
      fingerprint,
      null,
      storedRequest,
      items,
      "standard",
      createIdempotencyKey,
    );

    expect(request.idempotencyKey).toBe(
      "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    );
    expect(createIdempotencyKey).toHaveBeenCalledOnce();
  });
});
