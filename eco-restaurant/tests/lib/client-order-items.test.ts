import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClientOrderItems } from "@/app/klienti/order-items";

describe("ClientOrderItems", () => {
  it("renders quantity, unit price, and calculated item subtotal", () => {
    const markup = renderToStaticMarkup(
      createElement(ClientOrderItems, {
        items: [
          {
            dishName: "Test dish",
            quantity: 2,
            unitPrice: "12.50",
          },
        ],
      }),
    );

    expect(markup).toContain("Test dish × 2");
    expect(markup).toContain("/ njësi");
    expect(markup).toContain("Nëntotal");
    expect(markup).toContain("12,50");
    expect(markup).toContain("25,00");
  });
});
