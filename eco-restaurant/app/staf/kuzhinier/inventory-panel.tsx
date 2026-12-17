"use client";

import { useCallback, useEffect, useState } from "react";

type InventoryUnit = "kg" | "g" | "L" | "ml" | "piece";

type Recipe = {
  dishName: string;
  quantityPerDish: string;
  quantityUnit: InventoryUnit;
};

type Ingredient = {
  id: string;
  name: string;
  quantity: string;
  unit: InventoryUnit;
  recipes: Recipe[];
};

const unitLabels: Record<InventoryUnit, string> = {
  kg: "kg",
  g: "g",
  L: "L",
  ml: "ml",
  piece: "copë",
};

const QUANTITY_PATTERN = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,6})?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRecipe(value: unknown): value is Recipe {
  return (
    isRecord(value) &&
    typeof value.dishName === "string" &&
    typeof value.quantityPerDish === "string" &&
    isInventoryUnit(value.quantityUnit)
  );
}

function isInventoryUnit(value: unknown): value is InventoryUnit {
  return (
    value === "kg" ||
    value === "g" ||
    value === "L" ||
    value === "ml" ||
    value === "piece"
  );
}

function isIngredient(value: unknown): value is Ingredient {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.quantity === "string" &&
    isInventoryUnit(value.unit) &&
    Array.isArray(value.recipes) &&
    value.recipes.every(isRecipe)
  );
}

function parseUpdatedIngredient(
  value: unknown,
  recipes: Recipe[],
): Ingredient | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.quantity !== "string" ||
    !isInventoryUnit(value.unit)
  ) {
    return null;
  }

  return {
    id: value.id,
    name: value.name,
    quantity: value.quantity,
    unit: value.unit,
    recipes,
  };
}

export default function ChefInventoryPanel() {
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [loadingError, setLoadingError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [savingIngredientId, setSavingIngredientId] = useState<string | null>(
    null,
  );

  const loadInventory = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/staf/inventory", {
        cache: "no-store",
        signal,
      });
      const payload: unknown = await response.json();

      if (
        !response.ok ||
        !isRecord(payload) ||
        payload.success !== true ||
        !Array.isArray(payload.ingredients) ||
        !payload.ingredients.every(isIngredient)
      ) {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Inventari nuk mund të ngarkohej.";
        throw new Error(message);
      }

      setIngredients(payload.ingredients);
      setQuantities(
        Object.fromEntries(
          payload.ingredients.map((ingredient) => [
            ingredient.id,
            ingredient.quantity,
          ]),
        ),
      );
      setLoadingError("");
    } catch (error) {
      if (!signal?.aborted) {
        console.error("Gabim gjatë marrjes së inventarit të kuzhinës:", error);
        setLoadingError(
          error instanceof Error
            ? error.message
            : "Inventari nuk mund të ngarkohej.",
        );
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timerId = window.setTimeout(
      () => void loadInventory(controller.signal),
      0,
    );
    return () => {
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, [loadInventory]);

  async function saveQuantity(ingredient: Ingredient) {
    const quantity = quantities[ingredient.id] ?? ingredient.quantity;
    if (!QUANTITY_PATTERN.test(quantity)) {
      setActionError("Sasia duhet të jetë jo-negative dhe të ketë deri në 6 shifra dhjetore.");
      setActionMessage("");
      return;
    }

    setSavingIngredientId(ingredient.id);
    setActionError("");
    setActionMessage("");

    try {
      const response = await fetch("/api/staf/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ingredientId: ingredient.id,
          quantity,
        }),
      });
      const payload: unknown = await response.json();
      const updatedIngredient =
        isRecord(payload)
          ? parseUpdatedIngredient(payload.ingredient, ingredient.recipes)
          : null;

      if (
        !response.ok ||
        !isRecord(payload) ||
        payload.success !== true ||
        !updatedIngredient ||
        updatedIngredient.id !== ingredient.id
      ) {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Sasia e inventarit nuk mund të ruhej.";
        throw new Error(message);
      }

      setIngredients((current) =>
        current.map((item) =>
          item.id === ingredient.id ? updatedIngredient : item,
        ),
      );
      setQuantities((current) => ({
        ...current,
        [ingredient.id]: updatedIngredient.quantity,
      }));
      setActionMessage(`Stoku për ${ingredient.name} u përditësua.`);
    } catch (error) {
      console.error("Gabim gjatë përditësimit të stokut:", error);
      setActionError(
        error instanceof Error
          ? error.message
          : "Sasia e inventarit nuk mund të ruhej.",
      );
    } finally {
      setSavingIngredientId(null);
    }
  }

  return (
    <div className="space-y-4">
      {loadingError && (
        <p
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
        >
          {loadingError}
        </p>
      )}
      {actionError && (
        <p
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
        >
          {actionError}
        </p>
      )}
      {actionMessage && (
        <p
          role="status"
          className="rounded-xl border border-[#c6a15b]/40 bg-[#1a1815] px-4 py-3 text-sm text-[#f5efe4]"
        >
          {actionMessage}
        </p>
      )}

      {isLoading ? (
        <p className="rounded-xl border border-dashed border-[#5d5549] px-4 py-6 text-sm text-[#a9a39a]">
          Duke ngarkuar inventarin...
        </p>
      ) : ingredients.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[#5d5549] px-4 py-6 text-sm leading-6 text-[#a9a39a]">
          Nuk ka përbërës të regjistruar. Para pranimit të porosive duhen
          regjistruar përbërësit dhe recetat e verifikuara të pjatave.
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {ingredients.map((ingredient) => (
            <article
              key={ingredient.id}
              className="rounded-2xl border border-[#4b4439] bg-[#1a1815] p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h3 className="text-lg font-medium text-[#f5efe4]">
                  {ingredient.name}
                </h3>
                <span className="rounded-full border border-[#c6a15b]/50 px-3 py-1 text-xs text-[#c6a15b]">
                  {unitLabels[ingredient.unit]}
                </span>
              </div>

              <label
                htmlFor={`ingredient-quantity-${ingredient.id}`}
                className="mt-4 block text-xs font-medium uppercase tracking-[0.14em] text-[#a9a39a]"
              >
                Sasia aktuale ({unitLabels[ingredient.unit]})
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id={`ingredient-quantity-${ingredient.id}`}
                  type="number"
                  min="0"
                  step="0.000001"
                  value={quantities[ingredient.id] ?? ingredient.quantity}
                  onChange={(event) =>
                    setQuantities((current) => ({
                      ...current,
                      [ingredient.id]: event.currentTarget.value,
                    }))
                  }
                  className="min-w-0 flex-1 rounded-lg border border-[#5d5549] bg-[#11100e] px-3 py-2 text-sm text-[#f5efe4] outline-none focus:border-[#c6a15b]"
                />
                <button
                  type="button"
                  onClick={() => void saveQuantity(ingredient)}
                  disabled={savingIngredientId !== null}
                  className="rounded-lg border border-[#c6a15b] px-4 py-2 text-xs font-semibold uppercase tracking-wide text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingIngredientId === ingredient.id ? "Duke ruajtur..." : "Ruaj"}
                </button>
              </div>

              <div className="mt-4 border-t border-[#3b3731] pt-3">
                <p className="text-xs text-[#a9a39a]">Recetat e lidhura</p>
                {ingredient.recipes.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-sm text-[#d8d0c3]">
                    {ingredient.recipes.map((recipe, index) => (
                      <li key={`${recipe.dishName}-${index}`}>
                        {recipe.dishName} ·                         {recipe.quantityPerDish}{" "}
                        {unitLabels[recipe.quantityUnit]} / porcion
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-[#a9a39a]">
                    Nuk është lidhur me recetë.
                  </p>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
