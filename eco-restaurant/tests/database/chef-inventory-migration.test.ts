import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  fileURLToPath(
    new URL(
      "../../database/migrations/20261217_chef_inventory_recipes.sql",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("chef inventory migration safeguards", () => {
  it("revokes public execution without guessing the runtime database role", () => {
    expect(migration).toContain(
      "REVOKE ALL ON FUNCTION accept_chef_order_with_inventory(UUID) FROM PUBLIC;",
    );
    expect(migration).toContain(
      "Grant EXECUTE only after verifying the application runtime database role.",
    );
    expect(migration).not.toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION/i);
  });

  it.each([
    ["kg stock from g recipe", "ingredients.unit = 'kg'", "dish_recipes.quantity_unit = 'g'"],
    ["g stock from kg recipe", "ingredients.unit = 'g'", "dish_recipes.quantity_unit = 'kg'"],
    ["L stock from ml recipe", "ingredients.unit = 'L'", "dish_recipes.quantity_unit = 'ml'"],
    ["ml stock from L recipe", "ingredients.unit = 'ml'", "dish_recipes.quantity_unit = 'L'"],
  ])("converts %s before stock validation and deduction", (_label, stockUnit, recipeUnit) => {
    const conversion = new RegExp(
      `WHEN ${stockUnit}\\s+AND ${recipeUnit}\\s+THEN dish_recipes\\.quantity_per_dish (?:/|\\*) 1000`,
    );
    expect(migration).toMatch(conversion);
  });

  it("rejects incompatible recipe units and retains deterministic stock locks", () => {
    expect(migration).toContain("'unit_mismatch'::TEXT");
    expect(migration).toContain("FOR UPDATE OF ingredients");
    expect(migration).toContain(
      "ORDER BY ingredients.id",
    );
    expect(migration).toContain("FOR SHARE OF dish_recipes");
  });
});
