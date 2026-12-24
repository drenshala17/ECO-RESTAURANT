"use client";

import { useEffect, useState } from "react";

type OwnerMenuCategory = {
  id: string;
  name: string;
};

type OwnerMenuDish = {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description: string | null;
  price: string | null;
  imageUrl: string | null;
  isActive: boolean;
};

type NewMenuDish = {
  name: string;
  description: string;
  price: string;
  categoryId: string;
  imageUrl: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMenuCategory(value: unknown): value is OwnerMenuCategory {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string"
  );
}

function isMenuDish(value: unknown): value is OwnerMenuDish {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.categoryId === "string" &&
    typeof value.categoryName === "string" &&
    typeof value.name === "string" &&
    (value.description === null || typeof value.description === "string") &&
    (value.price === null || typeof value.price === "string") &&
    (value.imageUrl === null || typeof value.imageUrl === "string") &&
    typeof value.isActive === "boolean"
  );
}

function isMenuPayload(
  value: unknown,
): value is {
  success: true;
  categories: OwnerMenuCategory[];
  dishes: OwnerMenuDish[];
} {
  return (
    isRecord(value) &&
    value.success === true &&
    Array.isArray(value.categories) &&
    value.categories.every(isMenuCategory) &&
    Array.isArray(value.dishes) &&
    value.dishes.every(isMenuDish)
  );
}

function isDishPayload(
  value: unknown,
): value is { success: true; dish: OwnerMenuDish } {
  return (
    isRecord(value) && value.success === true && isMenuDish(value.dish)
  );
}

function getErrorMessage(value: unknown, fallback: string): string {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : fallback;
}

export default function OwnerMenuPanel() {
  const [categories, setCategories] = useState<OwnerMenuCategory[]>([]);
  const [dishes, setDishes] = useState<OwnerMenuDish[]>([]);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [operationError, setOperationError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [savingDishId, setSavingDishId] = useState<string | null>(null);
  const [deletingDishId, setDeletingDishId] = useState<string | null>(null);
  const [activatingDishId, setActivatingDishId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  useEffect(() => {
    let isActive = true;

    async function loadMenu() {
      try {
        const response = await fetch("/api/staf/owner/menu", {
          cache: "no-store",
        });
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          throw new Error("Përgjigjja për menynë nuk ishte e vlefshme.");
        }

        if (!response.ok) {
          throw new Error(getErrorMessage(payload, "Menuja nuk mund të ngarkohej."));
        }
        if (!isMenuPayload(payload)) {
          throw new Error("Përgjigjja për menynë nuk ishte e vlefshme.");
        }

        if (isActive) {
          setCategories(payload.categories);
          setDishes(payload.dishes);
          setLoadError("");
        }
      } catch (error) {
        console.error("Gabim gjatë ngarkimit të menysë për pronarin:", error);
        if (isActive) {
          setLoadError(
            error instanceof Error ? error.message : "Menuja nuk mund të ngarkohej.",
          );
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    void loadMenu();

    return () => {
      isActive = false;
    };
  }, []);

  async function savePrice(dishId: string, price: string) {
    setSavingDishId(dishId);
    setOperationError("");
    setSuccessMessage("");

    try {
      const response = await fetch("/api/staf/owner/menu", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dishId, price }),
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new Error("Përgjigjja për çmimin nuk ishte e vlefshme.");
      }

      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload, "Çmimi nuk mund të ruhej."),
        );
      }
      if (!isDishPayload(payload)) {
        throw new Error("Përgjigjja për çmimin nuk ishte e vlefshme.");
      }

      setDishes((currentDishes) =>
        currentDishes.map((dish) =>
          dish.id === payload.dish.id ? payload.dish : dish,
        ),
      );
      setPriceDrafts((currentDrafts) => ({
        ...currentDrafts,
        [dishId]: payload.dish.price ?? "",
      }));
      setSuccessMessage(`Çmimi për "${payload.dish.name}" u ruajt.`);
    } catch (error) {
      console.error("Gabim gjatë ruajtjes së çmimit të produktit:", error);
      setOperationError(
        error instanceof Error ? error.message : "Çmimi nuk mund të ruhej.",
      );
    } finally {
      setSavingDishId(null);
    }
  }

  async function createDish(product: NewMenuDish, form: HTMLFormElement) {
    setIsCreating(true);
    setOperationError("");
    setSuccessMessage("");

    try {
      const response = await fetch("/api/staf/owner/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(product),
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new Error("Përgjigjja për produktin nuk ishte e vlefshme.");
      }

      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload, "Produkti nuk mund të shtohej në menu."),
        );
      }
      if (!isDishPayload(payload)) {
        throw new Error("Përgjigjja për produktin nuk ishte e vlefshme.");
      }

      setDishes((currentDishes) =>
        [...currentDishes, payload.dish].sort(
          (left, right) =>
            left.categoryName.localeCompare(right.categoryName, "sq") ||
            left.name.localeCompare(right.name, "sq"),
        ),
      );
      form.reset();
      setSuccessMessage(`Produkti "${payload.dish.name}" u shtua në menu.`);
    } catch (error) {
      console.error("Gabim gjatë shtimit të produktit në menu:", error);
      setOperationError(
        error instanceof Error
          ? error.message
          : "Produkti nuk mund të shtohej në menu.",
      );
    } finally {
      setIsCreating(false);
    }
  }

  async function removeDish(dishId: string, dishName: string) {
    if (
      !window.confirm(
        "A je i sigurt që dëshiron ta largosh këtë produkt nga menuja?",
      )
    ) {
      return;
    }

    setDeletingDishId(dishId);
    setOperationError("");
    setSuccessMessage("");

    try {
      const response = await fetch("/api/staf/owner/menu", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dishId }),
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new Error("Përgjigjja për largimin e produktit nuk ishte e vlefshme.");
      }

      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload, "Produkti nuk mund të largohej nga menuja."),
        );
      }
      if (!isDishPayload(payload) || payload.dish.isActive) {
        throw new Error("Përgjigjja për largimin e produktit nuk ishte e vlefshme.");
      }

      setDishes((currentDishes) =>
        currentDishes.map((dish) =>
          dish.id === payload.dish.id ? payload.dish : dish,
        ),
      );
      setSuccessMessage(`Produkti "${dishName}" u largua nga menuja.`);
    } catch (error) {
      console.error("Gabim gjatë largimit të produktit nga menuja:", error);
      setOperationError(
        error instanceof Error
          ? error.message
          : "Produkti nuk mund të largohej nga menuja.",
      );
    } finally {
      setDeletingDishId(null);
    }
  }

  async function activateDish(dishId: string, dishName: string) {
    setActivatingDishId(dishId);
    setOperationError("");
    setSuccessMessage("");

    try {
      const response = await fetch("/api/staf/owner/menu", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dishId, isActive: true }),
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new Error("Përgjigjja për aktivizimin e produktit nuk ishte e vlefshme.");
      }

      if (!response.ok) {
        throw new Error(
          getErrorMessage(payload, "Produkti nuk mund të aktivizohej."),
        );
      }
      if (!isDishPayload(payload) || !payload.dish.isActive) {
        throw new Error("Përgjigjja për aktivizimin e produktit nuk ishte e vlefshme.");
      }

      setDishes((currentDishes) =>
        currentDishes.map((dish) =>
          dish.id === payload.dish.id ? payload.dish : dish,
        ),
      );
      setSuccessMessage(`Produkti "${dishName}" u aktivizua.`);
    } catch (error) {
      console.error("Gabim gjatë aktivizimit të produktit në menu:", error);
      setOperationError(
        error instanceof Error ? error.message : "Produkti nuk mund të aktivizohej.",
      );
    } finally {
      setActivatingDishId(null);
    }
  }

  const isBusy =
    isCreating ||
    savingDishId !== null ||
    deletingDishId !== null ||
    activatingDishId !== null;

  return (
    <main className="min-h-screen bg-[#11100e] text-[#f5efe4]">
      <div className="mx-auto max-w-7xl space-y-8 px-5 py-8 sm:px-8 sm:py-10 lg:px-12">
        <header>
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
            Menaxhimi
          </p>
          <h1 className="mt-2 text-3xl font-light tracking-tight sm:text-4xl">
            Menuja
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#a9a39a]">
            Ndryshoni çmimet ose shtoni produkte duke përdorur kategoritë
            ekzistuese.
          </p>
        </header>

        {loadError && (
          <p
            className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
            role="alert"
          >
            {loadError}
          </p>
        )}
        {operationError && (
          <p
            className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
            role="alert"
          >
            {operationError}
          </p>
        )}
        {successMessage && (
          <p
            className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-200"
            role="status"
          >
            {successMessage}
          </p>
        )}

        {isLoading ? (
          <p
            className="rounded-2xl border border-dashed border-[#5d5549] px-5 py-6 text-sm text-[#a9a39a]"
            role="status"
          >
            Duke ngarkuar menynë...
          </p>
        ) : (
          <>
            <section
              aria-labelledby="add-dish-heading"
              className="rounded-2xl border border-[#4b4439] bg-[#1a1815] p-5 sm:p-6"
            >
              <h2
                id="add-dish-heading"
                className="text-xl font-medium text-[#f5efe4]"
              >
                Shto produkt të ri
              </h2>
              <form
                className="mt-5 grid gap-4 sm:grid-cols-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = event.currentTarget;
                  const formData = new FormData(form);
                  void createDish(
                    {
                      name: String(formData.get("name") ?? ""),
                      description: String(formData.get("description") ?? ""),
                      price: String(formData.get("price") ?? ""),
                      categoryId: String(formData.get("categoryId") ?? ""),
                      imageUrl: String(formData.get("imageUrl") ?? ""),
                    },
                    form,
                  );
                }}
              >
                <label className="grid gap-2 text-sm text-[#d8d0c3]">
                  Emri
                  <input
                    name="name"
                    required
                    maxLength={200}
                    className="rounded-lg border border-[#5d5549] bg-[#11100e] px-3 py-2 text-sm text-[#f5efe4] outline-none focus:border-[#c6a15b]"
                  />
                </label>
                <label className="grid gap-2 text-sm text-[#d8d0c3]">
                  Kategoria
                  <select
                    name="categoryId"
                    required
                    defaultValue=""
                    disabled={categories.length === 0 || isBusy}
                    className="rounded-lg border border-[#5d5549] bg-[#11100e] px-3 py-2 text-sm text-[#f5efe4] outline-none focus:border-[#c6a15b] disabled:opacity-50"
                  >
                    <option value="" disabled>
                      Zgjidh kategorinë
                    </option>
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-2 text-sm text-[#d8d0c3]">
                  Çmimi (€)
                  <input
                    name="price"
                    type="number"
                    min="0"
                    max="99999999.99"
                    step="0.01"
                    required
                    className="rounded-lg border border-[#5d5549] bg-[#11100e] px-3 py-2 text-sm text-[#f5efe4] outline-none focus:border-[#c6a15b]"
                  />
                </label>
                <label className="grid gap-2 text-sm text-[#d8d0c3]">
                  Fotografia (URL, opsionale)
                  <input
                    name="imageUrl"
                    type="text"
                    maxLength={2048}
                    placeholder="https://..."
                    className="rounded-lg border border-[#5d5549] bg-[#11100e] px-3 py-2 text-sm text-[#f5efe4] outline-none focus:border-[#c6a15b]"
                  />
                </label>
                <label className="grid gap-2 text-sm text-[#d8d0c3] sm:col-span-2">
                  Përshkrimi (opsional)
                  <textarea
                    name="description"
                    maxLength={5000}
                    rows={3}
                    className="rounded-lg border border-[#5d5549] bg-[#11100e] px-3 py-2 text-sm text-[#f5efe4] outline-none focus:border-[#c6a15b]"
                  />
                </label>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={isBusy || categories.length === 0}
                    className="rounded-lg border border-[#c6a15b] px-4 py-2.5 text-sm font-semibold text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isCreating ? "Duke shtuar..." : "Shto produkt"}
                  </button>
                  {categories.length === 0 && (
                    <p className="mt-3 text-sm text-[#a9a39a]">
                      Nuk ka kategori ekzistuese për produktin e ri.
                    </p>
                  )}
                </div>
              </form>
            </section>

            <section aria-labelledby="menu-products-heading">
              <h2
                id="menu-products-heading"
                className="mb-4 text-xl font-medium text-[#f5efe4]"
              >
                Produktet ekzistuese
              </h2>
              {dishes.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-[#5d5549] px-5 py-6 text-sm text-[#a9a39a]">
                  Nuk ka produkte në menu.
                </p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {dishes.map((dish) => (
                    <article
                      key={dish.id}
                      className="rounded-2xl border border-[#4b4439] bg-[#1a1815] p-5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs text-[#c6a15b]">
                            {dish.categoryName}
                          </p>
                          <h3 className="mt-1 break-words text-lg font-medium text-[#f5efe4]">
                            {dish.name}
                          </h3>
                        </div>
                        <span
                          className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] ${
                            dish.isActive
                              ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200"
                              : "border-[#5d5549] text-[#a9a39a]"
                          }`}
                        >
                          {dish.isActive ? "Aktiv" : "Joaktiv"}
                        </span>
                      </div>
                      {dish.description && (
                        <p className="mt-3 line-clamp-3 text-sm leading-5 text-[#a9a39a]">
                          {dish.description}
                        </p>
                      )}
                      {dish.imageUrl && (
                        <p className="mt-3 break-all text-xs text-[#8f887e]">
                          Fotografia: {dish.imageUrl}
                        </p>
                      )}
                      <form
                        className="mt-4 flex flex-wrap items-end gap-3 border-t border-[#3b3731] pt-4"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void savePrice(
                            dish.id,
                            priceDrafts[dish.id] ?? dish.price ?? "",
                          );
                        }}
                      >
                        <label className="grid min-w-0 flex-1 gap-2 text-xs text-[#a9a39a]">
                          Çmimi (€)
                          <input
                            type="number"
                            min="0"
                            max="99999999.99"
                            step="0.01"
                            required
                            value={priceDrafts[dish.id] ?? dish.price ?? ""}
                            onChange={(event) =>
                              setPriceDrafts((currentDrafts) => ({
                                ...currentDrafts,
                                [dish.id]: event.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-[#5d5549] bg-[#11100e] px-3 py-2 text-sm text-[#f5efe4] outline-none focus:border-[#c6a15b]"
                          />
                        </label>
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="rounded-lg border border-[#c6a15b]/70 px-3 py-2 text-xs font-semibold text-[#d8b976] transition hover:bg-[#c6a15b]/10 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {savingDishId === dish.id
                            ? "Duke ruajtur..."
                            : "Ruaj çmimin"}
                        </button>
                      </form>
                      <button
                      type="button"
                      aria-label={
                        dish.isActive
                          ? `Largo ${dish.name} nga menuja`
                          : `Aktivizo ${dish.name}`
                      }
                      disabled={isBusy}
                      onClick={() =>
                        dish.isActive
                          ? void removeDish(dish.id, dish.name)
                          : void activateDish(dish.id, dish.name)
                      }
                      className="mt-3 w-full rounded-lg border border-[#c6a15b]/50 px-3 py-2 text-xs font-semibold text-[#d8b976] transition hover:bg-[#c6a15b]/10 disabled:cursor-not-allowed disabled:border-[#4b4439] disabled:text-[#8f887e] disabled:hover:bg-transparent"
                      >
                      {deletingDishId === dish.id
                        ? "Duke larguar..."
                        : activatingDishId === dish.id
                          ? "Duke aktivizuar..."
                          : dish.isActive
                            ? "Largo nga menuja"
                            : "Aktivizo"}
                      </button>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
