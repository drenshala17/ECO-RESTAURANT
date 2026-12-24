"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready"
  | "completed"
  | "cancelled";

type OrderItem = {
  dishName: string;
  quantity: number;
  unitPrice: string;
};

type FulfillmentType = "standard" | "delivery";

type KitchenOrder = {
  id: string;
  orderNumber: string;
  clientName: string;
  fulfillmentType: FulfillmentType;
  deliveryAddress?: string | null;
  items: OrderItem[];
  totalAmount: string;
  createdAt: string;
  status: OrderStatus;
};

type StatusSection = {
  status: "pending" | "confirmed" | "preparing" | "ready" | "cancelled";
  title: string;
};

type DisplayedOrderStatus = StatusSection["status"];
type OrderCounts = Record<DisplayedOrderStatus, number>;

const statusSections: StatusSection[] = [
  { status: "pending", title: "Porositë e reja" },
  { status: "confirmed", title: "Të pranuara" },
  { status: "preparing", title: "Në përgatitje" },
  { status: "ready", title: "Të gatshme" },
  { status: "cancelled", title: "Të anuluara" },
];

const initialOrderCounts: OrderCounts = {
  pending: 0,
  confirmed: 0,
  preparing: 0,
  ready: 0,
  cancelled: 0,
};

const statusLabels: Record<OrderStatus, string> = {
  pending: "E re",
  confirmed: "E konfirmuar",
  preparing: "Në përgatitje",
  ready: "E gatshme",
  completed: "E përfunduar",
  cancelled: "E anuluar",
};

const orderFilters: { label: string; value: OrderStatus | "all" }[] = [
  { label: "Të gjitha", value: "all" },
  { label: "Në pritje", value: "pending" },
  { label: "Të pranuara", value: "confirmed" },
  { label: "Në përgatitje", value: "preparing" },
  { label: "Gati", value: "ready" },
  { label: "Të përfunduara", value: "completed" },
  { label: "Të anuluara", value: "cancelled" },
];

const fulfillmentTypeLabels: Record<FulfillmentType, string> = {
  standard: "Marrje në lokal",
  delivery: "Delivery",
};

const statusActions: Partial<
  Record<OrderStatus, { nextStatus: OrderStatus; label: string }>
> = {
  pending: { nextStatus: "confirmed", label: "Prano porosinë" },
  confirmed: { nextStatus: "preparing", label: "Fillo përgatitjen" },
  preparing: { nextStatus: "ready", label: "Shëno si të gatshme" },
  ready: { nextStatus: "completed", label: "Përfundo porosinë" },
};

const ORDER_POLL_INTERVAL_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOrderStatus(value: unknown): value is OrderStatus {
  return (
    typeof value === "string" &&
    statusSections.some((section) => section.status === value)
  );
}

function isOrderCounts(value: unknown): value is OrderCounts {
  return (
    isRecord(value) &&
    statusSections.every((section) => {
      const count = value[section.status];
      return (
        typeof count === "number" &&
        Number.isSafeInteger(count) &&
        count >= 0
      );
    })
  );
}

function isDisplayedOrderStatus(
  status: OrderStatus,
): status is DisplayedOrderStatus {
  return statusSections.some((section) => section.status === status);
}

function isOrderItem(value: unknown): value is OrderItem {
  return (
    isRecord(value) &&
    typeof value.dishName === "string" &&
    typeof value.quantity === "number" &&
    typeof value.unitPrice === "string"
  );
}

function isKitchenOrder(value: unknown): value is KitchenOrder {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.orderNumber === "string" &&
    typeof value.clientName === "string" &&
    (value.fulfillmentType === "standard" ||
      value.fulfillmentType === "delivery") &&
    (value.deliveryAddress === undefined ||
      value.deliveryAddress === null ||
      typeof value.deliveryAddress === "string") &&
    Array.isArray(value.items) &&
    value.items.every(isOrderItem) &&
    typeof value.totalAmount === "string" &&
    typeof value.createdAt === "string" &&
    isOrderStatus(value.status)
  );
}

function formatCurrency(amount: string): string {
  const numericAmount = Number(amount);
  return Number.isFinite(numericAmount)
    ? `${numericAmount.toFixed(2)} €`
    : `${amount} €`;
}

function formatSubtotal(unitPrice: string, quantity: number): string {
  const unitPriceCents = Math.round(Number(unitPrice) * 100);
  return Number.isFinite(unitPriceCents)
    ? formatCurrency((unitPriceCents * quantity / 100).toFixed(2))
    : formatCurrency(unitPrice);
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat("sq-AL", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default function ChefOrdersPanel() {
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [selectedStatus, setSelectedStatus] =
    useState<OrderStatus | "all">("all");
  const [orderCounts, setOrderCounts] = useState<OrderCounts>(initialOrderCounts);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const requestInFlight = useRef(false);
  const latestRequestId = useRef(0);

  const visibleOrders =
    selectedStatus === "all"
      ? orders
      : orders.filter((order) => order.status === selectedStatus);
  const visibleStatusSections =
    selectedStatus === "all"
      ? statusSections
      : statusSections.filter((section) => section.status === selectedStatus);

  const refreshOrders = useCallback(async () => {
    if (requestInFlight.current) {
      return;
    }

    requestInFlight.current = true;
    const requestId = ++latestRequestId.current;

    try {
      const response = await fetch("/api/staf/orders", {
        cache: "no-store",
      });
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Porositë nuk mund të ngarkoheshin.";
        throw new Error(message);
      }

      if (
        !isRecord(payload) ||
        payload.success !== true ||
        !isOrderCounts(payload.counts) ||
        !Array.isArray(payload.orders) ||
        !payload.orders.every(isKitchenOrder)
      ) {
        throw new Error("Përgjigjja për porositë nuk ishte e vlefshme.");
      }

      if (requestId === latestRequestId.current) {
        setOrders(payload.orders);
        setOrderCounts(payload.counts);
        setLoadError("");
      }
    } catch (error) {
      if (requestId === latestRequestId.current) {
        console.error("Gabim gjatë marrjes së porosive të kuzhinierit:", error);
        setLoadError(
          error instanceof Error
            ? error.message
            : "Porositë nuk mund të ngarkoheshin.",
        );
      }
    } finally {
      requestInFlight.current = false;
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let intervalId: number | null = null;

    function stopPolling() {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    }

    function startPolling() {
      if (document.hidden || intervalId !== null) {
        return;
      }

      void refreshOrders();
      intervalId = window.setInterval(
        () => void refreshOrders(),
        ORDER_POLL_INTERVAL_MS,
      );
    }

    function handleVisibilityChange() {
      if (document.hidden) {
        stopPolling();
      } else {
        startPolling();
      }
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    startPolling();

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopPolling();
    };
  }, [refreshOrders]);

  async function updateOrderStatus(order: KitchenOrder) {
    const action = statusActions[order.status];
    if (!action || updatingOrderId) {
      return;
    }

    setUpdatingOrderId(order.id);
    setActionError("");

    try {
      const response = await fetch("/api/staf/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          status: action.nextStatus,
        }),
      });

      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Statusi i porosisë nuk mund të ndryshohej.";
        throw new Error(message);
      }

      if (
        !isRecord(payload) ||
        payload.success !== true ||
        payload.orderId !== order.id ||
        payload.status !== action.nextStatus
      ) {
        throw new Error("Përgjigjja për ndryshimin e statusit nuk ishte e vlefshme.");
      }

      latestRequestId.current += 1;
      setOrders((currentOrders) =>
        action.nextStatus === "completed"
          ? currentOrders.filter((currentOrder) => currentOrder.id !== order.id)
          : currentOrders.map((currentOrder) =>
              currentOrder.id === order.id
                ? { ...currentOrder, status: action.nextStatus }
                : currentOrder,
            ),
      );
      setOrderCounts((currentCounts) => {
        const nextCounts = { ...currentCounts };
        if (isDisplayedOrderStatus(order.status)) {
          nextCounts[order.status] = Math.max(0, nextCounts[order.status] - 1);
        }
        if (isDisplayedOrderStatus(action.nextStatus)) {
          nextCounts[action.nextStatus] += 1;
        }
        return nextCounts;
      });
      if (typeof payload.notificationWarning === "string") {
        setActionError(payload.notificationWarning);
      }
      void refreshOrders();
    } catch (error) {
      console.error("Gabim gjatë ndryshimit të statusit të porosisë:", error);
      setActionError(
        error instanceof Error
          ? error.message
          : "Statusi i porosisë nuk mund të ndryshohej.",
      );
    } finally {
      setUpdatingOrderId(null);
    }
  }

  return (
    <div className="space-y-5">
      <p className="text-xs text-[#a9a39a]" role="status">
        Lista rifreskohet automatikisht çdo 10 sekonda kur skeda është aktive.
      </p>

      {loadError && (
        <p
          className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
          role="alert"
        >
          {loadError}
        </p>
      )}
      {actionError && (
        <p
          className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
          role="alert"
        >
          {actionError}
        </p>
      )}

      {!isLoading && (
        <div
          aria-label="Filtro sipas statusit"
          className="mb-5 flex flex-wrap gap-2"
          role="group"
        >
          {orderFilters.map((filter) => (
            <button
              key={filter.value}
              type="button"
              aria-pressed={selectedStatus === filter.value}
              onClick={() => setSelectedStatus(filter.value)}
              className={`rounded-full border px-3 py-2 text-xs transition ${
                selectedStatus === filter.value
                  ? "border-[#c6a15b] bg-[#c6a15b]/15 text-[#f5efe4]"
                  : "border-[#4b4439] text-[#a9a39a] hover:border-[#c6a15b]/60 hover:text-[#f5efe4]"
              }`}
            >
              {filter.label}
            </button>
          ))}
        </div>
      )}

      {isLoading ? (
        <p className="rounded-xl border border-dashed border-[#5d5549] px-4 py-6 text-sm text-[#a9a39a]">
          Duke ngarkuar porositë...
        </p>
      ) : selectedStatus !== "all" && visibleOrders.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-[#5d5549] px-5 py-6 text-sm text-[#a9a39a]">
          Nuk ka porosi me këtë status.
        </p>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          {visibleStatusSections.map((section) => {
            const sectionOrders = orders.filter(
              (order) => order.status === section.status,
            );

            return (
              <section
                key={section.status}
                aria-labelledby={`orders-${section.status}`}
                className="rounded-2xl border border-[#4b4439] bg-[#1a1815] p-5 sm:p-6"
              >
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h3
                    id={`orders-${section.status}`}
                    className="text-lg font-medium text-[#f5efe4]"
                  >
                    {section.title}
                  </h3>
                  <span className="rounded-full border border-[#c6a15b]/50 px-3 py-1 text-xs text-[#c6a15b]">
                    {orderCounts[section.status]}
                  </span>
                </div>

                <div className="space-y-4">
                  {sectionOrders.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[#5d5549] px-4 py-5 text-sm text-[#a9a39a]">
                      Nuk ka porosi në këtë seksion.
                    </p>
                  ) : sectionOrders.map((order) => {
                    const action = statusActions[order.status];

                    return (
                      <article
                        key={order.id}
                        className="rounded-xl border border-[#3b3731] bg-[#11100e] p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#c6a15b]">
                              Numri i porosisë
                            </p>
                            <p className="mt-1 font-mono text-sm text-[#f5efe4]">
                              Porosia #{order.orderNumber}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full border border-[#c6a15b]/50 bg-[#c6a15b]/10 px-3 py-1 text-xs font-medium text-[#d8b976]">
                              {fulfillmentTypeLabels[order.fulfillmentType]}
                            </span>
                            <span
                              className={`rounded-full border px-3 py-1 text-xs ${
                                order.status === "cancelled"
                                  ? "border-red-400/40 bg-red-400/10 text-red-200"
                                  : "border-[#c6a15b]/40 text-[#c6a15b]"
                              }`}
                            >
                              {statusLabels[order.status]}
                            </span>
                          </div>
                        </div>

                        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                          <div>
                            <dt className="text-xs text-[#a9a39a]">Klienti</dt>
                            <dd className="mt-1 text-[#f5efe4]">
                              {order.clientName}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-xs text-[#a9a39a]">Data dhe ora</dt>
                            <dd className="mt-1 text-[#f5efe4]">
                              {formatDateTime(order.createdAt)}
                            </dd>
                          </div>
                        </dl>

                        {order.fulfillmentType === "delivery" &&
                          order.deliveryAddress && (
                            <dl className="mt-4 rounded-lg border border-[#4b4439] bg-[#1a1815] p-3 text-sm">
                              <div>
                                <dt className="text-xs text-[#a9a39a]">
                                  Adresa e dërgesës
                                </dt>
                                <dd className="mt-1 whitespace-pre-wrap break-words text-[#f5efe4]">
                                  {order.deliveryAddress}
                                </dd>
                              </div>
                            </dl>
                          )}

                        <div className="mt-4 border-t border-[#3b3731] pt-3">
                          <p className="mb-2 text-xs text-[#a9a39a]">Pjatat</p>
                          {order.items.length > 0 ? (
                            <ul className="space-y-2">
                              {order.items.map((item, index) => (
                                <li
                                  key={`${item.dishName}-${index}`}
                                  className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm"
                                >
                                  <span className="text-[#f5efe4]">
                                    {item.dishName} × {item.quantity}
                                  </span>
                                  <span className="text-[#c6a15b]">
                                    {formatCurrency(item.unitPrice)} / njësi ·{" "}
                                    Nëntotal{" "}
                                    {formatSubtotal(item.unitPrice, item.quantity)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-sm text-[#a9a39a]">
                              Nuk ka artikuj në këtë porosi.
                            </p>
                          )}
                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-[#3b3731] pt-3">
                          <span className="text-sm text-[#a9a39a]">Totali</span>
                          <span className="font-semibold text-[#c6a15b]">
                            {formatCurrency(order.totalAmount)}
                          </span>
                        </div>

                        {action && (
                          <button
                            type="button"
                            onClick={() => void updateOrderStatus(order)}
                            disabled={updatingOrderId !== null}
                            className="mt-4 w-full rounded-lg border border-[#c6a15b] px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.14em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {updatingOrderId === order.id
                              ? "Duke ruajtur..."
                              : action.label}
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
