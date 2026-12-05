"use client";

import { useCallback, useEffect, useState } from "react";

type PanelSection = "notifications" | "history";
type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready"
  | "completed"
  | "cancelled";
type FulfillmentType = "standard" | "delivery";

type ClientNotification = {
  id: string;
  orderNumber: string;
  message: string;
  readAt: string | null;
  createdAt: string;
};

type ClientOrderItem = {
  dishName: string;
  quantity: number;
  unitPrice: string;
};

type ClientOrder = {
  orderNumber: string;
  status: OrderStatus;
  totalAmount: string;
  createdAt: string;
  fulfillmentType: FulfillmentType;
  items: ClientOrderItem[];
};

const statusLabels: Record<OrderStatus, string> = {
  pending: "Në pritje",
  confirmed: "E konfirmuar",
  preparing: "Në përgatitje",
  ready: "Gati",
  completed: "E përfunduar",
  cancelled: "E anuluar",
};

const fulfillmentLabels: Record<FulfillmentType, string> = {
  standard: "Marrje në lokal",
  delivery: "Delivery",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isClientNotification(value: unknown): value is ClientNotification {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.orderNumber === "string" &&
    typeof value.message === "string" &&
    (value.readAt === null || typeof value.readAt === "string") &&
    typeof value.createdAt === "string"
  );
}

function isClientOrderItem(value: unknown): value is ClientOrderItem {
  return (
    isRecord(value) &&
    typeof value.dishName === "string" &&
    typeof value.quantity === "number" &&
    typeof value.unitPrice === "string"
  );
}

function isClientOrder(value: unknown): value is ClientOrder {
  return (
    isRecord(value) &&
    typeof value.orderNumber === "string" &&
    typeof value.totalAmount === "string" &&
    typeof value.createdAt === "string" &&
    (value.fulfillmentType === "standard" ||
      value.fulfillmentType === "delivery") &&
    typeof value.status === "string" &&
    Object.hasOwn(statusLabels, value.status) &&
    Array.isArray(value.items) &&
    value.items.every(isClientOrderItem)
  );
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

function formatCurrency(amount: string): string {
  const numericAmount = Number(amount);
  return Number.isFinite(numericAmount)
    ? new Intl.NumberFormat("sq-AL", {
        style: "currency",
        currency: "EUR",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(numericAmount)
    : `${amount} €`;
}

export default function ClientNotifications() {
  const [notifications, setNotifications] = useState<ClientNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [activeSection, setActiveSection] =
    useState<PanelSection>("notifications");
  const [isOpen, setIsOpen] = useState(false);
  const [isLoadingNotifications, setIsLoadingNotifications] = useState(true);
  const [notificationsError, setNotificationsError] = useState("");
  const [orders, setOrders] = useState<ClientOrder[]>([]);
  const [isLoadingOrders, setIsLoadingOrders] = useState(false);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [ordersError, setOrdersError] = useState("");

  const loadNotifications = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch("/api/klienti/notifications", {
      cache: "no-store",
      signal,
    });
    const payload: unknown = await response.json();

    if (
      !response.ok ||
      !isRecord(payload) ||
      payload.success !== true ||
      typeof payload.unreadCount !== "number" ||
      !Array.isArray(payload.notifications) ||
      !payload.notifications.every(isClientNotification)
    ) {
      const message =
        isRecord(payload) && typeof payload.error === "string"
          ? payload.error
          : "Njoftimet nuk mund të ngarkoheshin.";
      throw new Error(message);
    }

    if (!signal?.aborted) {
      setNotifications(payload.notifications);
      setUnreadCount(payload.unreadCount);
      setNotificationsError("");
      setIsLoadingNotifications(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      void loadNotifications(controller.signal).catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setNotificationsError(
            error instanceof Error
              ? error.message
              : "Njoftimet nuk mund të ngarkoheshin.",
          );
          setIsLoadingNotifications(false);
        }
      });
    };

    refresh();
    const intervalId = window.setInterval(refresh, 30_000);

    return () => {
      controller.abort();
      window.clearInterval(intervalId);
    };
  }, [loadNotifications]);

  async function openNotifications() {
    setIsOpen(true);
    setActiveSection("notifications");
    setNotificationsError("");

    try {
      const response = await fetch("/api/klienti/notifications", {
        method: "PATCH",
      });
      const payload: unknown = await response.json();
      if (
        !response.ok ||
        !isRecord(payload) ||
        payload.success !== true
      ) {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Njoftimet nuk mund të shënoheshin si të lexuara.";
        throw new Error(message);
      }

      await loadNotifications();
    } catch (error) {
      setNotificationsError(
        error instanceof Error
          ? error.message
          : "Njoftimet nuk mund të shënoheshin si të lexuara.",
      );
    }
  }

  async function openHistory() {
    setActiveSection("history");
    if (ordersLoaded || isLoadingOrders) {
      return;
    }

    setIsLoadingOrders(true);
    setOrdersError("");
    try {
      const response = await fetch("/api/orders", { cache: "no-store" });
      const payload: unknown = await response.json();
      if (
        !response.ok ||
        !isRecord(payload) ||
        payload.success !== true ||
        !Array.isArray(payload.orders) ||
        !payload.orders.every(isClientOrder)
      ) {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Historiku i porosive nuk mund të ngarkohej.";
        throw new Error(message);
      }

      setOrders(payload.orders);
      setOrdersLoaded(true);
    } catch (error) {
      setOrdersError(
        error instanceof Error
          ? error.message
          : "Historiku i porosive nuk mund të ngarkohej.",
      );
    } finally {
      setIsLoadingOrders(false);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          if (isOpen) {
            setIsOpen(false);
          } else {
            void openNotifications();
          }
        }}
        aria-label={`Njoftimet${unreadCount > 0 ? `, ${unreadCount} të palexuara` : ""}`}
        aria-expanded={isOpen}
        className="relative flex size-10 items-center justify-center rounded-lg border border-[#c6a15b]/60 text-lg text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e]"
      >
        <span aria-hidden="true">🔔</span>
        {unreadCount > 0 && (
          <span className="absolute -right-2 -top-2 min-w-5 rounded-full bg-red-600 px-1 text-[10px] font-bold leading-5 text-white">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <section
          role="dialog"
          aria-label="Njoftimet dhe historiku i porosive"
          className="fixed inset-x-3 top-20 z-50 mx-auto max-h-[78vh] max-w-lg overflow-hidden rounded-2xl border border-[#c6a15b]/50 bg-[#171512] shadow-2xl sm:left-auto sm:right-6 sm:inset-x-auto sm:w-[min(32rem,calc(100vw-3rem))]"
        >
          <header className="flex items-center justify-between border-b border-[#4b4439] px-4 py-3">
            <h2 className="font-medium text-[#f5efe4]">
              Njoftimet dhe porositë
            </h2>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Mbyll panelin"
              className="rounded-md px-2 py-1 text-lg text-[#a9a39a] hover:text-[#f5efe4]"
            >
              ×
            </button>
          </header>

          <div
            role="tablist"
            aria-label="Seksionet e panelit"
            className="flex border-b border-[#4b4439]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "notifications"}
              onClick={() => void openNotifications()}
              className={`flex-1 px-4 py-3 text-sm ${
                activeSection === "notifications"
                  ? "border-b-2 border-[#c6a15b] text-[#e2c47f]"
                  : "text-[#a9a39a]"
              }`}
            >
              Njoftimet
              {unreadCount > 0 && (
                <span className="ml-2 text-xs text-[#e2c47f]">
                  {unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSection === "history"}
              onClick={() => void openHistory()}
              className={`flex-1 px-4 py-3 text-sm ${
                activeSection === "history"
                  ? "border-b-2 border-[#c6a15b] text-[#e2c47f]"
                  : "text-[#a9a39a]"
              }`}
            >
              Historiku
            </button>
          </div>

          <div className="max-h-[calc(78vh-7rem)] overflow-y-auto p-4">
            {activeSection === "notifications" ? (
              <>
                {notificationsError && (
                  <p
                    className="mb-3 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 text-sm text-red-200"
                    role="alert"
                  >
                    {notificationsError}
                  </p>
                )}
                {isLoadingNotifications ? (
                  <p className="py-5 text-center text-sm text-[#a9a39a]">
                    Duke ngarkuar njoftimet...
                  </p>
                ) : notifications.length === 0 ? (
                  <p className="py-5 text-center text-sm text-[#a9a39a]">
                    Nuk keni njoftime ende.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {notifications.map((notification) => (
                      <li
                        key={notification.id}
                        className={`rounded-xl border p-3 ${
                          notification.readAt
                            ? "border-[#3b3731] bg-[#11100e]"
                            : "border-[#c6a15b]/50 bg-[#c6a15b]/10"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="text-sm font-medium text-[#f5efe4]">
                            Porosia #{notification.orderNumber}
                          </p>
                          {!notification.readAt && (
                            <span className="mt-1 size-2 shrink-0 rounded-full bg-[#e2c47f]" />
                          )}
                        </div>
                        <p className="mt-1 text-sm text-[#d8d0c3]">
                          {notification.message}
                        </p>
                        <time className="mt-2 block text-xs text-[#a9a39a]">
                          {formatDateTime(notification.createdAt)}
                        </time>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <>
                {ordersError && (
                  <p
                    className="mb-3 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 text-sm text-red-200"
                    role="alert"
                  >
                    {ordersError}
                  </p>
                )}
                {isLoadingOrders ? (
                  <p className="py-5 text-center text-sm text-[#a9a39a]">
                    Duke ngarkuar historikun...
                  </p>
                ) : orders.length === 0 ? (
                  <p className="py-5 text-center text-sm text-[#a9a39a]">
                    Nuk keni bërë ende porosi.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {orders.map((order) => (
                      <li
                        key={order.orderNumber}
                        className="rounded-xl border border-[#3b3731] bg-[#11100e] p-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="font-mono text-sm text-[#f5efe4]">
                            Porosia #{order.orderNumber}
                          </p>
                          <span className="text-xs text-[#e2c47f]">
                            {statusLabels[order.status]}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-[#a9a39a]">
                          {formatDateTime(order.createdAt)} ·{" "}
                          {fulfillmentLabels[order.fulfillmentType]}
                        </p>
                        <ul className="mt-3 space-y-1 text-sm text-[#d8d0c3]">
                          {order.items.map((item, index) => (
                            <li key={`${item.dishName}-${index}`}>
                              {item.dishName} × {item.quantity}
                            </li>
                          ))}
                        </ul>
                        <p className="mt-3 border-t border-[#3b3731] pt-2 text-right text-sm font-semibold text-[#c6a15b]">
                          {formatCurrency(order.totalAmount)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
