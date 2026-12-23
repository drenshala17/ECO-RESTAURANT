import { describe, expect, it } from "vitest";
import {
  cartReducer,
  initialCartState,
  type CartDish,
} from "@/lib/order-cart";

const firstDish: CartDish = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  slug: "first-dish",
  name: "First dish",
  description: null,
  price: "12.50",
  category: "Main",
  image: null,
  imageAlt: "First dish",
};
const secondDish: CartDish = {
  ...firstDish,
  id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  name: "Second dish",
  slug: "second-dish",
};

describe("cartReducer fulfillment state", () => {
  it("increments an existing dish instead of creating a duplicate cart row", () => {
    let state = cartReducer(initialCartState, {
      type: "add",
      dish: firstDish,
    });
    state = cartReducer(state, { type: "add", dish: firstDish });

    expect(state.items).toEqual([{ dish: firstDish, quantity: 2 }]);
  });

  it("preserves Delivery when adding and removing multiple items", () => {
    let state = cartReducer(initialCartState, {
      type: "set-fulfillment",
      fulfillmentType: "delivery",
    });
    state = cartReducer(state, { type: "add", dish: firstDish });
    state = cartReducer(state, { type: "add", dish: secondDish });
    state = cartReducer(state, {
      type: "change-quantity",
      dishId: firstDish.id,
      change: 1,
    });
    state = cartReducer(state, { type: "remove", dishId: secondDish.id });

    expect(state.fulfillmentType).toBe("delivery");
    expect(state.items).toHaveLength(1);
    expect(state.items[0]?.quantity).toBe(2);
  });
});
