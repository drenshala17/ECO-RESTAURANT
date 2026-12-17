"use client";

import {
  Suspense,
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useClientRegistration } from "@/lib/use-client-registration";
import { useClientSession } from "@/lib/use-client-session";
import { parseRetryAfterSeconds } from "@/lib/retry-after";
import ClientNotifications from "@/app/client-notifications";
import PushNotifications from "@/app/push-notifications";

type Dish = {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  price: string | null;
  category: string;
  image: string | null;
  imageAlt: string;
};

type MenuApiDish = {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  price: string | number | null;
  image_url: string | null;
  category_name: string;
};

type MenuApiResponse = {
  categories: string[];
  dishes: MenuApiDish[];
  deliveryEnabled: boolean;
};

type FavoriteState = {
  userId: string;
  dishIds: string[];
};

type FulfillmentType = "standard" | "delivery";

type OrderResult = {
  orderNumber: string;
  status: string;
  totalAmount: string;
};

type PendingOrderRequest = {
  fingerprint: string;
  idempotencyKey: string;
};

type ModalView =
  | "closed"
  | "options"
  | "register"
  | "login"
  | "success"
  | "error";

const PENDING_ORDER_STORAGE_KEY = "eco-restaurant:pending-order-request";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const googleOAuthMessages: Record<string, string> = {
  success: "Kyçja me Google u krye. Sesioni po verifikohet.",
  linked: "Llogaria Google u lidh me llogarinë tuaj.",
  account_exists:
    "Ekziston tashmë një llogari me këtë email. Kyçuni fillimisht me email dhe fjalëkalim, pastaj nisni lidhjen e Google nga llogaria juaj. Llogaritë nuk bashkohen automatikisht.",
  email_conflict:
    "Email-i i Google i përket një llogarie tjetër ECO-RESTAURANT. Dilni dhe kyçuni te ajo llogari përpara se ta lidhni Google.",
  link_required:
    "Për të lidhur Google, kyçuni fillimisht në llogarinë tuaj ECO-RESTAURANT.",
  conflict:
    "Kjo llogari Google është lidhur me një përdorues tjetër ose llogaria juaj ka tashmë një Google të lidhur.",
  cancelled: "Kyçja me Google u anulua.",
  failed: "Kyçja me Google nuk u përfundua. Ju lutemi provoni përsëri.",
};

const allCategoriesLabel = "Të gjitha";
const favoritesCategoryLabel = "Favoritet";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readPendingOrderRequest(): PendingOrderRequest | null {
  try {
    const storedValue = window.sessionStorage.getItem(PENDING_ORDER_STORAGE_KEY);
    if (!storedValue) {
      return null;
    }

    const stored: unknown = JSON.parse(storedValue);
    if (
      isRecord(stored) &&
      typeof stored.fingerprint === "string" &&
      typeof stored.idempotencyKey === "string" &&
      UUID_PATTERN.test(stored.idempotencyKey)
    ) {
      return {
        fingerprint: stored.fingerprint,
        idempotencyKey: stored.idempotencyKey,
      };
    }
  } catch {
    return null;
  }

  return null;
}

function getPendingOrderRequest(
  fingerprint: string,
  currentRequest: PendingOrderRequest | null,
): PendingOrderRequest {
  if (currentRequest?.fingerprint === fingerprint) {
    return currentRequest;
  }

  const storedRequest = readPendingOrderRequest();
  if (storedRequest?.fingerprint === fingerprint) {
    return storedRequest;
  }

  return {
    fingerprint,
    idempotencyKey: crypto.randomUUID(),
  };
}

function persistPendingOrderRequest(request: PendingOrderRequest): void {
  try {
    window.sessionStorage.setItem(
      PENDING_ORDER_STORAGE_KEY,
      JSON.stringify(request),
    );
  } catch {
    return;
  }
}

function clearStoredPendingOrderRequest(idempotencyKey: string): void {
  const storedRequest = readPendingOrderRequest();
  if (storedRequest?.idempotencyKey !== idempotencyKey) {
    return;
  }

  try {
    window.sessionStorage.removeItem(PENDING_ORDER_STORAGE_KEY);
  } catch {
    return;
  }
}

function formatPrice(price: string | number | null): string | null {
  if (price === null) {
    return null;
  }

  const numericPrice = Number(price);
  return Number.isFinite(numericPrice)
    ? `${numericPrice.toFixed(2)} €`
    : null;
}

export default function Home() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#11100e]" />}>
      <HomeContent />
    </Suspense>
  );
}

function HomeContent() {
  const searchParams = useSearchParams();
  const initialDishId = searchParams.get("dish");
  const googleOAuthResult = searchParams.get("google_oauth");
  const [dishes, setDishes] = useState<Dish[]>([]);
  const [menuCategories, setMenuCategories] = useState<string[]>([]);
  const [favoriteState, setFavoriteState] = useState<FavoriteState | null>(null);
  const [favoriteError, setFavoriteError] = useState("");
  const [pendingFavoriteIds, setPendingFavoriteIds] = useState<string[]>([]);
  const [deliveryEnabled, setDeliveryEnabled] = useState(false);
  const [menuStatus, setMenuStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [menuRetryCount, setMenuRetryCount] = useState(0);
  const [selectedCategory, setSelectedCategory] =
    useState(allCategoriesLabel);
  const [selectedDish, setSelectedDish] = useState<Dish | null>(null);
  const [modalView, setModalView] = useState<ModalView>("closed");
  const [quantity, setQuantity] = useState("1");
  const [fulfillmentType, setFulfillmentType] =
    useState<FulfillmentType>("standard");
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [requiresLogin, setRequiresLogin] = useState(false);
  const [orderError, setOrderError] = useState("");
  const [orderRetryAfterSeconds, setOrderRetryAfterSeconds] = useState(0);
  const [orderResult, setOrderResult] = useState<OrderResult | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const pendingOrderRequest = useRef<PendingOrderRequest | null>(null);
  const [modalMessage, setModalMessage] = useState(
    googleOAuthResult
      ? (googleOAuthMessages[googleOAuthResult] ??
        googleOAuthMessages.failed)
      : "",
  );
  const [menuError, setMenuError] = useState("");
  const clientSession = useClientSession();
  const clientUserId =
    clientSession.user?.role === "client" ? clientSession.user.id : null;
  const registration = useClientRegistration(() => {
    setModalMessage(
      "Llogaria u krijua me sukses. Nuk jeni kyçur automatikisht; kyçuni për të vazhduar.",
    );
    setModalView("success");
  });

  useEffect(() => {
    if (orderRetryAfterSeconds <= 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      setOrderRetryAfterSeconds((seconds) => Math.max(0, seconds - 1));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [orderRetryAfterSeconds]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadMenu() {
      try {
        const response = await fetch("/api/menu", {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error("Menu API returned an unsuccessful response.");
        }

        const data = (await response.json()) as MenuApiResponse;
        if (
          !Array.isArray(data.categories) ||
          !Array.isArray(data.dishes) ||
          typeof data.deliveryEnabled !== "boolean"
        ) {
          throw new Error("Menu API returned an invalid response.");
        }

        const loadedDishes = data.dishes.map((dish) => ({
          id: dish.id,
          slug: dish.slug,
          name: dish.name,
          description: dish.description,
          price: formatPrice(dish.price),
          category: dish.category_name,
          image: dish.image_url,
          imageAlt: dish.name,
        }));

        setMenuCategories(data.categories);
        setDeliveryEnabled(data.deliveryEnabled);
        setDishes(loadedDishes);
        setMenuStatus("ready");
        setMenuError("");

        if (initialDishId) {
          const initialDish =
            loadedDishes.find(
              (dish) => dish.id === initialDishId || dish.slug === initialDishId,
            ) ?? null;

          if (initialDish?.price) {
            setSelectedDish(initialDish);
            if (googleOAuthResult) {
              setModalMessage(
                googleOAuthMessages[googleOAuthResult] ??
                  googleOAuthMessages.failed,
              );
              setModalView(
                googleOAuthResult === "success" ||
                  googleOAuthResult === "linked"
                  ? "options"
                  : "error",
              );
            } else {
              setModalView("options");
            }
          }
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }

        console.error("Gabim gjatë marrjes së menysë:", error);
        setMenuError("Menuja nuk mund të ngarkohej. Provoni përsëri.");
        setMenuStatus("error");
      }
    }

    void loadMenu();

    return () => controller.abort();
  }, [googleOAuthResult, initialDishId, menuRetryCount]);

  useEffect(() => {
    if (!clientUserId) {
      return;
    }

    const userId = clientUserId;
    let active = true;

    async function loadFavorites() {
      try {
        const response = await fetch("/api/klienti/favorites", {
          cache: "no-store",
        });
        const payload: unknown = await response.json();

        if (
          !response.ok ||
          !isRecord(payload) ||
          payload.success !== true ||
          !Array.isArray(payload.favorites) ||
          !payload.favorites.every((favorite) => typeof favorite === "string")
        ) {
          const message =
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Favoritet nuk mund të ngarkoheshin.";
          throw new Error(message);
        }

        if (active) {
          setFavoriteState({ userId, dishIds: payload.favorites });
          setFavoriteError("");
        }
      } catch (error) {
        if (active) {
          console.error("Gabim gjatë ngarkimit të Favoriteteve:", error);
          setFavoriteError(
            error instanceof Error
              ? error.message
              : "Favoritet nuk mund të ngarkoheshin.",
          );
        }
      }
    }

    void loadFavorites();

    return () => {
      active = false;
    };
  }, [clientUserId]);

  const favoriteDishIds =
    clientUserId && favoriteState?.userId === clientUserId
      ? favoriteState.dishIds
      : [];
  const favoritesAreLoading =
    clientUserId !== null &&
    favoriteState?.userId !== clientUserId &&
    !favoriteError;
  const categories = [
    allCategoriesLabel,
    ...menuCategories.filter(
      (category) =>
        category !== allCategoriesLabel && category !== favoritesCategoryLabel,
    ),
    favoritesCategoryLabel,
  ];
  const visibleDishes =
    selectedCategory === allCategoriesLabel
      ? dishes
      : selectedCategory === favoritesCategoryLabel
        ? dishes.filter((dish) => favoriteDishIds.includes(dish.id))
        : dishes.filter((dish) => dish.category === selectedCategory);
  const parsedQuantity = Number(quantity);
  const isValidQuantity =
    Number.isInteger(parsedQuantity) &&
    parsedQuantity >= 1 &&
    parsedQuantity <= 100;

  function handleOrder(dish: Dish) {
    if (dish.price === null) {
      return;
    }

    setQuantity("1");
    setFulfillmentType("standard");
    setRequiresLogin(false);
    setOrderError("");
    setOrderResult(null);
    setModalMessage("");
    setSelectedDish(dish);
    setModalView("options");
  }

  async function toggleFavorite(dishId: string) {
    if (!clientUserId) {
      setFavoriteError("Kyçu si klient për të ruajtur ushqimet e preferuara.");
      return;
    }

    const currentFavorites =
      favoriteState?.userId === clientUserId ? favoriteState.dishIds : null;
    if (!currentFavorites) {
      setFavoriteError("Favoritet po ngarkohen. Provo përsëri pas pak.");
      return;
    }

    const wasFavorite = currentFavorites.includes(dishId);
    setFavoriteState({
      userId: clientUserId,
      dishIds: wasFavorite
        ? currentFavorites.filter((id) => id !== dishId)
        : [...currentFavorites, dishId],
    });
    setFavoriteError("");
    setPendingFavoriteIds((current) =>
      current.includes(dishId) ? current : [...current, dishId],
    );

    try {
      const response = await fetch("/api/klienti/favorites", {
        method: wasFavorite ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dishId }),
      });
      const payload: unknown = await response.json();

      if (
        !response.ok ||
        !isRecord(payload) ||
        payload.success !== true ||
        payload.favorite !== !wasFavorite
      ) {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Favoritet nuk mund të përditësoheshin.";
        throw new Error(message);
      }
    } catch (error) {
      setFavoriteState((current) => {
        if (current?.userId !== clientUserId) {
          return current;
        }

        return {
          userId: clientUserId,
          dishIds: wasFavorite
            ? current.dishIds.includes(dishId)
              ? current.dishIds
              : [...current.dishIds, dishId]
            : current.dishIds.filter((id) => id !== dishId),
        };
      });
      setFavoriteError(
        error instanceof Error
          ? error.message
          : "Favoritet nuk mund të përditësoheshin.",
      );
    } finally {
      setPendingFavoriteIds((current) =>
        current.filter((id) => id !== dishId),
      );
    }
  }

  function getGoogleOAuthHref(
    dishId: string,
    intent: "login" | "link",
  ) {
    const parameters = new URLSearchParams({ dish: dishId });
    if (intent === "link") {
      parameters.set("intent", "link");
    }

    return `/api/auth/google?${parameters.toString()}`;
  }

  async function handleConfirmOrder() {
    if (
      !selectedDish ||
      !clientSession.user ||
      clientSession.user.role !== "client" ||
      requiresLogin ||
      !isValidQuantity ||
      isSubmittingOrder ||
      orderRetryAfterSeconds > 0
    ) {
      return;
    }

    const orderRequest = {
      dishId: selectedDish.id,
      quantity: parsedQuantity,
      fulfillmentType,
    };
    const fingerprint = JSON.stringify(orderRequest);
    const pendingRequest = getPendingOrderRequest(
      fingerprint,
      pendingOrderRequest.current,
    );
    pendingOrderRequest.current = pendingRequest;
    persistPendingOrderRequest(pendingRequest);
    const idempotencyKey = pendingRequest.idempotencyKey;

    setIsSubmittingOrder(true);
    setOrderError("");

    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(orderRequest),
      });

      let result: unknown = null;
      try {
        result = await response.json();
      } catch {
        result = null;
      }

      if (response.status === 429 || response.status === 503) {
        setOrderRetryAfterSeconds(
          parseRetryAfterSeconds(response.headers.get("Retry-After")),
        );
      }

      if (response.status === 401) {
        setRequiresLogin(true);
        setOrderError(
          "Sesioni ka skaduar. Kyçuni përsëri për të konfirmuar porosinë.",
        );
        setModalView("login");
        return;
      }

      if (!response.ok) {
        const message =
          isRecord(result) && typeof result.error === "string"
            ? result.error
            : "Porosia nuk mund të dërgohej. Provoni përsëri.";
        throw new Error(message);
      }

      if (
        !isRecord(result) ||
        result.success !== true ||
        typeof result.orderNumber !== "string" ||
        typeof result.status !== "string" ||
        typeof result.totalAmount !== "string"
      ) {
        throw new Error("Përgjigjja për porosinë nuk ishte e vlefshme.");
      }

      if (pendingOrderRequest.current?.idempotencyKey === idempotencyKey) {
        pendingOrderRequest.current = null;
      }
      clearStoredPendingOrderRequest(idempotencyKey);
      setOrderResult({
        orderNumber: result.orderNumber,
        status: result.status,
        totalAmount: result.totalAmount,
      });
      setModalView("success");
    } catch (error) {
      setOrderError(
        error instanceof Error
          ? error.message
          : "Porosia nuk mund të dërgohej. Provoni përsëri.",
      );
    } finally {
      setIsSubmittingOrder(false);
    }
  }

  async function handleLoginSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOrderError("");
    const success = await clientSession.login(loginEmail, loginPassword);
    if (success) {
      setRequiresLogin(false);
      setModalMessage("Kyçja u krye me sukses. Sesioni juaj është aktiv.");
      setModalView("options");
    }
  }

  return (
    <main className="min-h-screen bg-[#11100e] text-[#f5efe4]">
      <header className="border-b border-[#c6a15b]/20 bg-[#11100e]/95">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-8 sm:py-5 lg:flex lg:items-center lg:justify-between lg:px-12">
          <div className="flex items-center justify-between gap-3">
            <Link
              href="/"
              className="flex min-w-0 items-center gap-2 sm:gap-3"
              aria-label="ECO-RESTAURANT"
            >
              <span className="flex size-9 shrink-0 items-center justify-center border border-[#c6a15b] text-lg font-semibold text-[#c6a15b] sm:size-10">
                E
              </span>
              <span className="truncate text-xs font-semibold tracking-[0.16em] text-[#f5efe4] sm:text-base sm:tracking-[0.3em]">
                ECO-RESTAURANT
              </span>
            </Link>
            <div className="flex shrink-0 items-center gap-3">
              <span className="hidden text-xs uppercase tracking-[0.25em] text-[#a9a39a] sm:block">
                Kuzhinë e zgjedhur
              </span>
              {clientSession.user && (
                <button
                  type="button"
                  onClick={() => {
                    void clientSession.logout();
                  }}
                  disabled={clientSession.isSubmitting}
                  className={`shrink-0 border border-[#c6a15b]/60 px-3 py-2 text-[10px] uppercase tracking-[0.12em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] disabled:cursor-not-allowed disabled:opacity-50 sm:text-xs ${
                    clientSession.user.role === "client" ? "sm:hidden" : ""
                  }`}
                >
                  {clientSession.isSubmitting ? "..." : "Dil"}
                </button>
              )}
            </div>
          </div>
          {clientSession.user?.role === "client" && (
            <div className="mt-3 flex min-w-0 items-center justify-between gap-2 text-xs sm:justify-start sm:gap-3 lg:mt-0 lg:justify-end lg:gap-4">
              <div className="flex min-w-0 flex-nowrap items-center gap-2 sm:gap-3">
                <span
                  className="max-w-14 truncate text-[#d8d0c3] sm:max-w-none"
                  title={clientSession.user.first_name}
                >
                  {clientSession.user.first_name}
                </span>
                <Link
                  href="/klienti/porosite"
                  className="whitespace-nowrap border border-[#c6a15b]/60 px-2 py-2 text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] sm:px-3"
                >
                  <span className="sm:hidden">Porositë</span>
                  <span className="hidden sm:inline">Porositë e mia</span>
                </Link>
                <ClientNotifications />
                <PushNotifications />
              </div>
              <button
                type="button"
                onClick={() => {
                  void clientSession.logout();
                }}
                disabled={clientSession.isSubmitting}
                className="hidden shrink-0 border border-[#c6a15b]/60 px-3 py-2 uppercase tracking-[0.12em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] disabled:cursor-not-allowed disabled:opacity-50 sm:block"
              >
                {clientSession.isSubmitting ? "..." : "Dil"}
              </button>
            </div>
          )}
        </div>
      </header>

      <section className="relative overflow-hidden border-b border-[#c6a15b]/20">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,_rgba(198,161,91,0.18),_transparent_40%),radial-gradient(circle_at_bottom_left,_rgba(198,161,91,0.08),_transparent_35%)]" />
        <div className="relative mx-auto max-w-7xl px-4 pb-14 pt-16 sm:px-8 sm:pb-28 sm:pt-32 lg:px-12">
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b] sm:mb-6 sm:tracking-[0.35em]">
            Shije që mbetet
          </p>
          <h1 className="max-w-3xl text-4xl font-light leading-[1.08] tracking-tight text-[#f5efe4] sm:text-7xl">
            Një përvojë e veçantë,
            <span className="block text-[#c6a15b]">në çdo pjatë.</span>
          </h1>
          <p className="mt-5 max-w-xl text-sm leading-6 text-[#a9a39a] sm:mt-7 sm:text-lg sm:leading-7">
            Përbërës të zgjedhur, teknikë moderne dhe pasion për shijen.
            Mirë se vini në tryezën tonë.
          </p>
          <a
            href="#menuja"
            className="mt-7 inline-flex items-center gap-3 border border-[#c6a15b] px-5 py-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] sm:mt-9 sm:px-6 sm:text-xs sm:tracking-[0.2em]"
          >
            Shiko menunë
            <span aria-hidden="true">↓</span>
          </a>
        </div>
      </section>

      <section id="menuja" className="mx-auto max-w-7xl px-4 py-12 sm:px-8 sm:py-20 lg:px-12">
        <div className="mb-7 flex flex-col gap-4 lg:mb-10 lg:flex-row lg:items-end lg:justify-between lg:gap-6">
          <div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
              Menuja jonë
            </p>
            <h2 className="text-3xl font-light tracking-tight text-[#f5efe4] sm:text-4xl">
              Zgjedhje të kuruara
            </h2>
          </div>
          <div
            className="flex min-w-0 max-w-full flex-nowrap gap-2 overflow-x-auto overscroll-x-contain pb-2 lg:flex-wrap lg:overflow-visible lg:pb-0 [&::-webkit-scrollbar]:hidden"
            role="group"
            aria-label="Kategoritë e ushqimeve"
            style={{ scrollbarWidth: "none" }}
          >
            {categories.map((category) => {
              const isSelected = selectedCategory === category;

              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedCategory(category)}
                  className={`shrink-0 whitespace-nowrap border px-4 py-2 text-xs font-medium transition ${
                    isSelected
                      ? "border-[#c6a15b] bg-[#c6a15b] text-[#11100e]"
                      : "border-[#5d5549] text-[#a9a39a] hover:border-[#c6a15b] hover:text-[#c6a15b]"
                  }`}
                  aria-pressed={isSelected}
                >
                  {category}
                </button>
              );
            })}
          </div>
        </div>

        {favoriteError && (
          <p
            className="mb-5 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-100"
            role="status"
          >
            {favoriteError}
          </p>
        )}

        {menuStatus === "loading" && (
          <p className="text-sm text-[#a9a39a]" role="status">
            Menuja po ngarkohet...
          </p>
        )}
        {menuStatus === "error" && (
          <div
            className="flex flex-col items-start gap-4 rounded-xl border border-red-500/40 bg-red-950/30 p-5 text-sm text-red-200"
            role="alert"
          >
            <p>{menuError}</p>
            <button
              type="button"
              onClick={() => {
                setMenuStatus("loading");
                setMenuRetryCount((count) => count + 1);
              }}
              className="border border-[#c6a15b] px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e]"
            >
              Provo përsëri
            </button>
          </div>
        )}
        {menuStatus === "ready" && dishes.length === 0 && (
          <p className="text-sm text-[#a9a39a]">
            Nuk ka pjata të disponueshme për momentin.
          </p>
        )}
        {menuStatus === "ready" &&
          dishes.length > 0 &&
          visibleDishes.length === 0 &&
          selectedCategory !== favoritesCategoryLabel && (
            <p className="text-sm text-[#a9a39a]">
              Nuk ka pjata në këtë kategori.
            </p>
          )}
        {menuStatus === "ready" &&
          selectedCategory === favoritesCategoryLabel &&
          visibleDishes.length === 0 && (
            <p className="text-sm text-[#a9a39a]">
              {!clientUserId
                ? "Kyçu si klient për të parë ushqimet e tua të preferuara."
                : favoritesAreLoading
                  ? "Favoritet po ngarkohen..."
                  : "Nuk ke ende ushqime të preferuara."}
            </p>
          )}

        {menuStatus === "ready" && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleDishes.map((dish) => (
              <article
                key={dish.id}
                className="group flex min-h-40 overflow-hidden rounded-2xl border border-[#3b3731] bg-[#1a1815] transition hover:border-[#c6a15b]/70"
              >
                <div className="flex min-w-0 flex-1 flex-col justify-between p-4 sm:p-5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-[#c6a15b]">
                        {dish.category}
                      </span>
                      <button
                        type="button"
                        onClick={() => void toggleFavorite(dish.id)}
                        disabled={pendingFavoriteIds.includes(dish.id)}
                        aria-label={
                          favoriteDishIds.includes(dish.id)
                            ? `Hiq ${dish.name} nga Favoritet`
                            : `Shto ${dish.name} te Favoritet`
                        }
                        aria-pressed={favoriteDishIds.includes(dish.id)}
                        className={`-mt-2 -mr-2 flex size-10 shrink-0 items-center justify-center rounded-full text-2xl transition focus:outline-none focus:ring-2 focus:ring-[#c6a15b] disabled:cursor-wait disabled:opacity-60 ${
                          favoriteDishIds.includes(dish.id)
                            ? "text-[#e2c47f]"
                            : "text-[#a9a39a] hover:text-[#e2c47f]"
                        }`}
                      >
                        <span aria-hidden="true">
                          {favoriteDishIds.includes(dish.id) ? "★" : "☆"}
                        </span>
                      </button>
                    </div>
                    <h3 className="mt-2 text-lg font-medium leading-tight text-[#f5efe4]">
                      {dish.name}
                    </h3>
                    <p className="mt-2 line-clamp-2 text-xs leading-5 text-[#a9a39a]">
                      {dish.description}
                    </p>
                  </div>
                  <span className="mt-4 text-sm font-semibold text-[#c6a15b]">
                    {dish.price ?? "Çmimi nuk është caktuar"}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleOrder(dish)}
                    disabled={dish.price === null}
                    className="mt-4 w-full rounded-lg border border-[#c6a15b] px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] focus:outline-none focus:ring-2 focus:ring-[#c6a15b] focus:ring-offset-2 focus:ring-offset-[#1a1815] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-[#c6a15b]"
                    aria-label={`Porosit ${dish.name}`}
                  >
                    Porosit
                  </button>
                </div>
                <div className="relative order-2 w-32 shrink-0 overflow-hidden bg-[#2a2722] sm:w-36">
                  {dish.image ? (
                    <img
                      src={dish.image}
                      alt={dish.imageAlt}
                      className="size-full object-cover transition duration-500 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex size-full items-center justify-center p-3 text-center text-xs text-[#a9a39a]">
                      Foto nuk është e disponueshme
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <footer className="border-t border-[#c6a15b]/20 px-5 py-8 sm:px-8 lg:px-12">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 sm:flex-row">
          <p className="text-xs tracking-wide text-[#6f6960]">
            Përgatitur me kujdes. Shërbyer me pasion.
          </p>
          <Link
            href="/staf/kyc"
            className="text-[11px] font-medium uppercase tracking-[0.2em] text-[#6f6960] transition hover:text-[#c6a15b]"
          >
            Kyçja e stafit
          </Link>
        </div>
      </footer>

      {selectedDish &&
        selectedDish.price !== null &&
        modalView !== "closed" && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 px-4 py-6 backdrop-blur-sm sm:px-6"
          role="presentation"
          onClick={() => setModalView("closed")}
        >
          <section
            className="relative my-auto w-full max-w-lg rounded-3xl border border-[#c6a15b]/40 bg-[#1a1815] p-6 shadow-2xl shadow-black/50 sm:p-9"
            role="dialog"
            aria-modal="true"
            aria-labelledby="order-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setModalView("closed")}
              className="absolute right-5 top-5 flex size-9 items-center justify-center rounded-full border border-[#4b4439] text-lg text-[#a9a39a] transition hover:border-[#c6a15b] hover:text-[#c6a15b]"
              aria-label="Mbyll dritaren"
            >
              ×
            </button>

            <div className="pr-10">
              <p className="text-[10px] font-semibold uppercase tracking-[0.3em] text-[#c6a15b]">
                Porosia juaj
              </p>
              <h2
                id="order-modal-title"
                className="mt-3 text-2xl font-light tracking-tight text-[#f5efe4] sm:text-3xl"
              >
                {selectedDish.name}
              </h2>
            </div>

            {modalView === "options" && (
              <div className="mt-7 space-y-4">
                {modalMessage && (
                  <p
                    role="status"
                    className="rounded-xl border border-[#c6a15b]/40 bg-[#11100e] px-4 py-3 text-sm text-[#f5efe4]"
                  >
                    {modalMessage}
                  </p>
                )}
                {orderError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
                  >
                    {orderError}
                  </p>
                )}
                {orderRetryAfterSeconds > 0 && (
                  <p
                    role="status"
                    className="rounded-xl border border-[#c6a15b]/40 bg-[#11100e] px-4 py-3 text-sm text-[#f5efe4]"
                  >
                    Ju lutemi prisni {orderRetryAfterSeconds} sekonda para se të
                    provoni përsëri.
                  </p>
                )}
                {clientSession.isCheckingSession &&
                !clientSession.user &&
                !requiresLogin ? (
                  <p className="text-sm text-[#a9a39a]" role="status">
                    Duke verifikuar sesionin...
                  </p>
                ) : clientSession.user && !requiresLogin ? (
                  <>
                    <p className="text-sm text-[#a9a39a]">
                      Jeni kyçur si {clientSession.user.first_name}{" "}
                      {clientSession.user.last_name}.
                    </p>
                    {clientSession.user.role === "client" ? (
                      <>
                        <fieldset className="space-y-2">
                          <legend className="block text-xs font-medium uppercase tracking-[0.14em] text-[#d8d0c3]">
                            Mënyra e porosisë
                          </legend>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <button
                              type="button"
                              aria-pressed={fulfillmentType === "standard"}
                              onClick={() => setFulfillmentType("standard")}
                              className={`rounded-xl border px-4 py-3 text-sm transition ${
                                fulfillmentType === "standard"
                                  ? "border-[#c6a15b] bg-[#c6a15b]/10 text-[#f5efe4]"
                                  : "border-[#5d5549] text-[#a9a39a] hover:border-[#c6a15b]/60"
                              }`}
                            >
                              Marrje në lokal
                            </button>
                            {deliveryEnabled && (
                              <button
                                type="button"
                                aria-pressed={fulfillmentType === "delivery"}
                                onClick={() => setFulfillmentType("delivery")}
                                className={`rounded-xl border px-4 py-3 text-sm transition ${
                                  fulfillmentType === "delivery"
                                    ? "border-[#c6a15b] bg-[#c6a15b]/10 text-[#f5efe4]"
                                    : "border-[#5d5549] text-[#a9a39a] hover:border-[#c6a15b]/60"
                                }`}
                              >
                                Delivery
                              </button>
                            )}
                          </div>
                        </fieldset>
                        <div className="space-y-2">
                          <label
                            htmlFor="order-quantity"
                            className="block text-xs font-medium uppercase tracking-[0.14em] text-[#d8d0c3]"
                          >
                            Sasia
                          </label>
                          <input
                            id="order-quantity"
                            type="number"
                            min={1}
                            max={100}
                            step={1}
                            value={quantity}
                            onChange={(event) => {
                              setQuantity(event.currentTarget.value);
                              setOrderError("");
                            }}
                            aria-invalid={!isValidQuantity}
                            className="w-full rounded-xl border border-[#5d5549] bg-[#11100e] px-4 py-3 text-sm text-[#f5efe4] outline-none transition focus:border-[#c6a15b]"
                          />
                          {!isValidQuantity && (
                            <p className="text-xs text-red-200" role="alert">
                              Sasia duhet të jetë numër i plotë nga 1 deri në 100.
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleConfirmOrder()}
                          disabled={
                            !isValidQuantity ||
                            isSubmittingOrder ||
                            orderRetryAfterSeconds > 0
                          }
                          className="w-full rounded-xl bg-[#c6a15b] px-5 py-3.5 text-sm font-semibold text-[#11100e] transition hover:bg-[#d8b976] disabled:cursor-not-allowed disabled:opacity-70"
                        >
                          {isSubmittingOrder
                            ? "Duke dërguar porosinë..."
                            : orderRetryAfterSeconds > 0
                              ? `Prisni ${orderRetryAfterSeconds} s`
                              : "Konfirmo porosinë"}
                        </button>
                      </>
                    ) : (
                      <p
                        className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
                        role="alert"
                      >
                        Vetëm klientët mund të bëjnë porosi.
                      </p>
                    )}
                    {!clientSession.googleLinked && (
                      <form
                        action={getGoogleOAuthHref(selectedDish.id, "link")}
                        method="post"
                      >
                        <button
                          type="submit"
                          className="w-full rounded-xl border border-[#c6a15b] px-4 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e]"
                        >
                          Lidh llogarinë me Google
                        </button>
                      </form>
                    )}
                  </>
                ) : (
                  <>
                    <p className="text-sm text-[#a9a39a]">
                      Zgjidhni si dëshironi të vazhdoni.
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setModalView("register")}
                        className="rounded-xl border border-[#c6a15b] bg-[#c6a15b] px-4 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#11100e] transition hover:bg-[#d8b976]"
                      >
                        Regjistrohu
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalView("login")}
                        className="rounded-xl border border-[#c6a15b] px-4 py-3 text-xs font-semibold uppercase tracking-[0.14em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e]"
                      >
                        Kyçu
                      </button>
                    </div>
                    <a
                      href={getGoogleOAuthHref(selectedDish.id, "login")}
                      className="block w-full rounded-xl border border-[#c6a15b] px-4 py-3 text-center text-xs font-semibold uppercase tracking-[0.14em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e]"
                    >
                      Vazhdo me Google
                    </a>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setModalView("closed")}
                  className="w-full pt-2 text-xs text-[#a9a39a] transition hover:text-[#c6a15b]"
                >
                  Kthehu te zgjedhja e ushqimit
                </button>
              </div>
            )}

            {modalView === "register" && (
              <div className="mt-7">
                <button
                  type="button"
                  onClick={() => setModalView("options")}
                  className="mb-5 text-sm text-[#a9a39a] transition hover:text-[#c6a15b]"
                >
                  ← Kthehu te opsionet
                </button>
                <form
                  onSubmit={registration.handleSubmit}
                  noValidate
                  className="space-y-4"
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <ModalField
                      id="emri"
                      label="Emri"
                      value={registration.form.emri}
                      error={registration.errors.emri}
                      onChange={(value) => registration.handleChange("emri", value)}
                    />
                    <ModalField
                      id="mbiemri"
                      label="Mbiemri"
                      value={registration.form.mbiemri}
                      error={registration.errors.mbiemri}
                      onChange={(value) => registration.handleChange("mbiemri", value)}
                    />
                  </div>
                  <ModalField
                    id="email"
                    label="Email"
                    type="email"
                    value={registration.form.email}
                    error={registration.errors.email}
                    onChange={(value) => registration.handleChange("email", value)}
                  />
                  <ModalField
                    id="fjalekalimi"
                    label="Fjalëkalimi"
                    type="password"
                    value={registration.form.fjalekalimi}
                    error={registration.errors.fjalekalimi}
                    onChange={(value) =>
                      registration.handleChange("fjalekalimi", value)
                    }
                  />
                  <ModalField
                    id="konfirmimi"
                    label="Konfirmimi i fjalëkalimit"
                    type="password"
                    value={registration.form.konfirmimi}
                    error={registration.errors.konfirmimi}
                    onChange={(value) =>
                      registration.handleChange("konfirmimi", value)
                    }
                  />
                  {registration.submissionStatus === "error" &&
                    registration.submissionMessage && (
                    <p
                      role="alert"
                      className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
                    >
                      {registration.submissionMessage}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={registration.isSubmitting}
                    className="w-full rounded-xl bg-[#c6a15b] px-5 py-3.5 text-sm font-semibold text-[#11100e] transition hover:bg-[#d8b976] disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    {registration.isSubmitting
                      ? "Duke u regjistruar..."
                      : "Regjistrohu"}
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => setModalView("login")}
                  className="mt-5 w-full text-center text-xs text-[#a9a39a] transition hover:text-[#c6a15b]"
                >
                  Ke tashmë llogari? Kyçu
                </button>
                <button
                  type="button"
                  onClick={() => setModalView("closed")}
                  className="mt-3 w-full text-center text-xs text-[#a9a39a] transition hover:text-[#c6a15b]"
                >
                  Kthehu te zgjedhja e ushqimit
                </button>
              </div>
            )}

            {modalView === "login" && (
              <div className="mt-7">
                <button
                  type="button"
                  onClick={() => setModalView("options")}
                  className="mb-5 text-sm text-[#a9a39a] transition hover:text-[#c6a15b]"
                >
                  ← Kthehu te opsionet
                </button>
                <form onSubmit={handleLoginSubmit} className="space-y-4">
                  <ModalField
                    id="login-email"
                    label="Email"
                    type="email"
                    value={loginEmail}
                    onChange={setLoginEmail}
                  />
                  <ModalField
                    id="login-password"
                    label="Fjalëkalimi"
                    type="password"
                    value={loginPassword}
                    onChange={setLoginPassword}
                  />
                  {(orderError || clientSession.error) && (
                    <p
                      role="alert"
                      className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
                    >
                      {orderError || clientSession.error}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={
                      clientSession.isCheckingSession ||
                      clientSession.isSubmitting
                    }
                    className="w-full rounded-xl bg-[#c6a15b] px-5 py-3.5 text-sm font-semibold text-[#11100e] transition hover:bg-[#d8b976] disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    {clientSession.isCheckingSession
                      ? "Duke kontrolluar sesionin..."
                      : clientSession.isSubmitting
                        ? "Duke u kyçur..."
                        : "Kyçu"}
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => setModalView("register")}
                  className="mt-5 w-full text-center text-xs text-[#a9a39a] transition hover:text-[#c6a15b]"
                >
                  Nuk ke llogari? Regjistrohu
                </button>
                <button
                  type="button"
                  onClick={() => setModalView("closed")}
                  className="mt-3 w-full text-center text-xs text-[#a9a39a] transition hover:text-[#c6a15b]"
                >
                  Kthehu te zgjedhja e ushqimit
                </button>
              </div>
            )}

            {modalView === "success" && (
              <div className="mt-7 space-y-5">
                {orderResult ? (
                  <>
                    <p
                      role="status"
                      className="rounded-xl border border-[#c6a15b]/40 bg-[#11100e] px-4 py-4 text-sm leading-6 text-[#f5efe4]"
                    >
                      Porosia u regjistrua me sukses.
                    </p>
                    <dl className="space-y-3 rounded-xl border border-[#4b4439] bg-[#11100e] p-4 text-sm">
                      <div>
                        <dt className="text-xs uppercase tracking-[0.12em] text-[#a9a39a]">
                          Numri i porosisë
                        </dt>
                        <dd className="mt-1 break-all font-mono text-[#f5efe4]">
                          Porosia #{orderResult.orderNumber}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-[#a9a39a]">Statusi</dt>
                        <dd className="text-[#f5efe4]">{orderResult.status}</dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-[#a9a39a]">Totali</dt>
                        <dd className="font-semibold text-[#c6a15b]">
                          {formatPrice(orderResult.totalAmount) ??
                            `${orderResult.totalAmount} €`}
                        </dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      onClick={() => setModalView("closed")}
                      className="w-full rounded-xl border border-[#c6a15b] px-5 py-3 text-sm font-semibold text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e]"
                    >
                      Kthehu te zgjedhja e ushqimit
                    </button>
                  </>
                ) : (
                  <>
                    <p
                      role="status"
                      className="rounded-xl border border-[#c6a15b]/40 bg-[#11100e] px-4 py-4 text-sm leading-6 text-[#f5efe4]"
                    >
                      {modalMessage}
                    </p>
                    {!clientSession.user && (
                      <button
                        type="button"
                        onClick={() => setModalView("login")}
                        className="w-full rounded-xl bg-[#c6a15b] px-5 py-3 text-sm font-semibold text-[#11100e] transition hover:bg-[#d8b976]"
                      >
                        Kyçu për të vazhduar porosinë
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setModalView("closed")}
                      className="w-full rounded-xl border border-[#c6a15b] px-5 py-3 text-sm font-semibold text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e]"
                    >
                      Kthehu te zgjedhja e ushqimit
                    </button>
                  </>
                )}
              </div>
            )}

            {modalView === "error" && (
              <div className="mt-7 space-y-4">
                <p
                  role="alert"
                  className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm leading-6 text-red-200"
                >
                  {modalMessage}
                </p>
                {(googleOAuthResult === "account_exists" ||
                  googleOAuthResult === "link_required") && (
                  <button
                    type="button"
                    onClick={() => setModalView("login")}
                    className="w-full rounded-xl bg-[#c6a15b] px-5 py-3 text-sm font-semibold text-[#11100e] transition hover:bg-[#d8b976]"
                  >
                    Kyçu me email dhe fjalëkalim
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setModalMessage("");
                    setModalView("options");
                  }}
                  className="w-full rounded-xl border border-[#c6a15b] px-5 py-3 text-sm font-semibold text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e]"
                >
                  Kthehu te opsionet
                </button>
                <button
                  type="button"
                  onClick={() => setModalView("closed")}
                  className="w-full pt-1 text-xs text-[#a9a39a] transition hover:text-[#c6a15b]"
                >
                  Kthehu te zgjedhja e ushqimit
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}

function ModalField({
  id,
  label,
  type = "text",
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  type?: "text" | "email" | "password";
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const errorId = `modal-${id}-error`;

  return (
    <div>
      <label htmlFor={`modal-${id}`} className="mb-2 block text-sm font-medium text-[#d8d0c3]">
        {label}
      </label>
      <input
        id={`modal-${id}`}
        name={id}
        type={type}
        value={value}
        required
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-xl border border-[#4b4439] bg-[#11100e] px-4 py-3 text-sm text-[#f5efe4] outline-none transition placeholder:text-[#6f6960] focus:border-[#c6a15b] focus:ring-2 focus:ring-[#c6a15b]/20"
      />
      {error && (
        <p id={errorId} className="mt-2 text-sm text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
