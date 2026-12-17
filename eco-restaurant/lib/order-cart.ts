export type CartDish = {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  price: string | null;
  category: string;
  image: string | null;
  imageAlt: string;
};

export type CartItem = {
  dish: CartDish;
  quantity: number;
};

export type FulfillmentType = "standard" | "delivery";

export type CartState = {
  items: CartItem[];
  fulfillmentType: FulfillmentType;
};

export type CartAction =
  | { type: "hydrate"; items: CartItem[] }
  | { type: "add"; dish: CartDish }
  | { type: "change-quantity"; dishId: string; change: number }
  | { type: "remove"; dishId: string }
  | { type: "set-fulfillment"; fulfillmentType: FulfillmentType }
  | { type: "clear" };

export const initialCartState: CartState = {
  items: [],
  fulfillmentType: "standard",
};

export function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case "hydrate":
      return { ...state, items: action.items };
    case "add": {
      const existingItem = state.items.find(
        (item) => item.dish.id === action.dish.id,
      );
      if (!existingItem) {
        return {
          ...state,
          items: [...state.items, { dish: action.dish, quantity: 1 }],
        };
      }

      if (existingItem.quantity >= 100) {
        return state;
      }

      return {
        ...state,
        items: state.items.map((item) =>
          item.dish.id === action.dish.id
            ? { ...item, quantity: item.quantity + 1 }
            : item,
        ),
      };
    }
    case "change-quantity":
      return {
        ...state,
        items: state.items.flatMap((item) => {
          if (item.dish.id !== action.dishId) {
            return [item];
          }

          const quantity = item.quantity + action.change;
          return quantity > 0 && quantity <= 100
            ? [{ ...item, quantity }]
            : quantity <= 0
              ? []
              : [item];
        }),
      };
    case "remove":
      return {
        ...state,
        items: state.items.filter((item) => item.dish.id !== action.dishId),
      };
    case "set-fulfillment":
      return { ...state, fulfillmentType: action.fulfillmentType };
    case "clear":
      return { ...state, items: [], fulfillmentType: "standard" };
  }
}
