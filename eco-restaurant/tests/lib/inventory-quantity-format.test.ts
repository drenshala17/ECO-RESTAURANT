import { describe, expect, it } from "vitest";
import { formatInventoryQuantity } from "@/lib/inventory-quantity-format";

describe("formatInventoryQuantity", () => {
  it("formats kilograms with three decimal places and rounds extra precision", () => {
    expect(formatInventoryQuantity("9.949996", "kg")).toBe("9.950");
    expect(formatInventoryQuantity("10", "kg")).toBe("10.000");
    expect(formatInventoryQuantity("2.5", "kg")).toBe("2.500");
  });

  it("formats grams with three decimal places", () => {
    expect(formatInventoryQuantity("250", "g")).toBe("250.000");
    expect(formatInventoryQuantity("12.5", "g")).toBe("12.500");
  });

  it("formats liters with three decimal places", () => {
    expect(formatInventoryQuantity("2.5", "L")).toBe("2.500");
    expect(formatInventoryQuantity("10", "L")).toBe("10.000");
  });

  it("formats pieces as whole numbers", () => {
    expect(formatInventoryQuantity("10.000000", "piece")).toBe("10");
    expect(formatInventoryQuantity("25", "piece")).toBe("25");
    expect(formatInventoryQuantity("9.5", "piece")).toBe("10");
  });

  it("carries rounding across the integer boundary", () => {
    expect(formatInventoryQuantity("9.9996", "kg")).toBe("10.000");
  });
});
