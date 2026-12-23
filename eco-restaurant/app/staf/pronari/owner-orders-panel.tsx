"use client";

import { useEffect, useState } from "react";

type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready"
  | "completed"
  | "cancelled";

type FulfillmentType = "standard" | "delivery";

type OrderItem = {
  name: string;
  quantity: number;
  unitPrice: string;
};

type OwnerOrder = {
  id: string;
  orderNumber: string;
  clientName: string | null;
  fulfillmentType: FulfillmentType;
  deliveryAddress?: string | null;
  status: OrderStatus;
  totalAmount: string;
  createdAt: string;
  items: OrderItem[];
};

const statusLabels: Record<OrderStatus, string> = {
  pending: "Në pritje",
  confirmed: "Të pranuara",
  preparing: "Në përgatitje",
  ready: "Gati",
  completed: "Të përfunduara",
  cancelled: "Të anuluara",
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

const statusStyles: Record<OrderStatus, string> = {
  pending: "border-sky-400/40 bg-sky-400/10 text-sky-200",
  confirmed: "border-blue-400/40 bg-blue-400/10 text-blue-200",
  preparing: "border-amber-400/40 bg-amber-400/10 text-amber-200",
  ready: "border-emerald-400/40 bg-emerald-400/10 text-emerald-200",
  completed: "border-[#c6a15b]/50 bg-[#c6a15b]/10 text-[#d8b976]",
  cancelled: "border-red-400/40 bg-red-400/10 text-red-200",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOrderStatus(value: unknown): value is OrderStatus {
  return (
    typeof value === "string" &&
    Object.hasOwn(statusLabels, value)
  );
}

function isOrderItem(value: unknown): value is OrderItem {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.quantity === "number" &&
    Number.isInteger(value.quantity) &&
    value.quantity > 0 &&
    typeof value.unitPrice === "string"
  );
}

function isOwnerOrder(value: unknown): value is OwnerOrder {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.orderNumber === "string" &&
    (value.clientName === null || typeof value.clientName === "string") &&
    (value.fulfillmentType === "standard" ||
      value.fulfillmentType === "delivery") &&
    (value.deliveryAddress === undefined ||
      value.deliveryAddress === null ||
      typeof value.deliveryAddress === "string") &&
    isOrderStatus(value.status) &&
    typeof value.totalAmount === "string" &&
    Number.isFinite(Number(value.totalAmount)) &&
    typeof value.createdAt === "string" &&
    Array.isArray(value.items) &&
    value.items.every(isOrderItem)
  );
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

type OwnerOrdersPanelProps = {
  compact?: boolean;
  limit?: 3 | 4 | 5;
};

export default function OwnerOrdersPanel({
  compact = false,
  limit,
}: OwnerOrdersPanelProps) {
  const [orders, setOrders] = useState<OwnerOrder[]>([]);
  const [selectedStatus, setSelectedStatus] =
    useState<OrderStatus | "all">("all");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let isActive = true;
    const endpoint = limit
      ? `/api/staf/owner/orders?limit=${limit}`
      : "/api/staf/owner/orders";

    async function loadOrders() {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
        });
        let payload: unknown;

        try {
          payload = await response.json();
        } catch {
          throw new Error("Përgjigjja për porositë nuk ishte e vlefshme.");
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
          !Array.isArray(payload.orders) ||
          !payload.orders.every(isOwnerOrder)
        ) {
          throw new Error("Përgjigjja për porositë nuk ishte e vlefshme.");
        }

        if (isActive) {
          setOrders(payload.orders);
          setLoadError("");
        }
      } catch (error) {
        console.error("Gabim gjatë ngarkimit të porosive të pronarit:", error);
        if (isActive) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Porositë nuk mund të ngarkoheshin.",
          );
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    void loadOrders();

    return () => {
      isActive = false;
    };
  }, [limit]);

  const visibleOrders =
    selectedStatus === "all"
      ? orders
      : orders.filter((order) => order.status === selectedStatus);

  if (isLoading) {
    return (
      <p
        className="rounded-2xl border border-dashed border-[#5d5549] px-5 py-6 text-sm text-[#a9a39a]"
        role="status"
      >
        Duke ngarkuar porositë...
      </p>
    );
  }

  if (loadError) {
    return (
      <p
        className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
        role="alert"
      >
        {loadError}
      </p>
    );
  }

  const filterControls = !compact && (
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
  );

  if (orders.length === 0) {
    return (
      <>
        {filterControls}
        <p className="rounded-2xl border border-dashed border-[#5d5549] px-5 py-6 text-sm text-[#a9a39a]">
          Nuk ka porosi për momentin.
        </p>
      </>
    );
  }

  if (visibleOrders.length === 0) {
    return (
      <>
        {filterControls}
        <p className="rounded-2xl border border-dashed border-[#5d5549] px-5 py-6 text-sm text-[#a9a39a]">
          Nuk ka porosi me këtë status.
        </p>
      </>
    );
  }

  return (
    <>
      {filterControls}
      <div className={`grid gap-5 ${compact ? "" : "xl:grid-cols-2"}`}>
      {visibleOrders.map((order) => (
        <article
          key={order.id}
          className={`rounded-2xl border border-[#4b4439] bg-[#1a1815] ${
            compact ? "p-4 sm:p-5" : "p-5 sm:p-6"
          }`}
        >
          {compact ? (
            <dl className="grid gap-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0">
                <dt className="text-xs text-[#a9a39a]">Numri i porosisë</dt>
                <dd className="mt-1 font-mono text-sm text-[#f5efe4]">
                  Porosia #{order.orderNumber}
                </dd>
              </div>
              <span
                className={`w-fit rounded-full border px-3 py-1 text-xs ${statusStyles[order.status]}`}
              >
                {statusLabels[order.status]}
              </span>
              <div>
                <dt className="text-xs text-[#a9a39a]">Data</dt>
                <dd className="mt-1 text-[#f5efe4]">
                  {formatDateTime(order.createdAt)}
                </dd>
              </div>
              <div className="sm:text-right">
                <dt className="text-xs text-[#a9a39a]">Totali</dt>
                <dd className="mt-1 font-semibold text-[#c6a15b]">
                  {formatCurrency(order.totalAmount)}
                </dd>
              </div>
              {order.fulfillmentType === "delivery" &&
                order.deliveryAddress && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-[#a9a39a]">
                      Adresa e dërgesës
                    </dt>
                    <dd className="mt-1 whitespace-pre-wrap break-words text-[#f5efe4]">
                      {order.deliveryAddress}
                    </dd>
                  </div>
                )}
            </dl>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#c6a15b]">
                    Numri i porosisë
                  </p>
                  <p className="mt-1 font-mono text-sm text-[#f5efe4]">
                    Porosia #{order.orderNumber}
                  </p>
                </div>
                <span
                  className={`rounded-full border px-3 py-1 text-xs ${statusStyles[order.status]}`}
                >
                  {statusLabels[order.status]}
                </span>
              </div>

              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-xs text-[#a9a39a]">Klienti</dt>
                  <dd className="mt-1 break-words text-[#f5efe4]">
                    {order.clientName || "Emër i padisponueshëm"}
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
                  <dl className="mt-4 rounded-lg border border-[#4b4439] bg-[#11100e] p-3 text-sm">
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
                <p className="mb-2 text-xs text-[#a9a39a]">Produktet</p>
                {order.items.length > 0 ? (
                  <ul className="space-y-2">
                    {order.items.map((item, index) => (
                      <li
                        key={`${item.name}-${index}`}
                        className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm"
                      >
                        <span className="break-words text-[#f5efe4]">
                          {item.name} × {item.quantity}
                        </span>
                        <span className="text-right text-[#a9a39a]">
                          {formatCurrency(item.unitPrice)} / njësi ·{" "}
                          {formatCurrency(
                            (Number(item.unitPrice) * item.quantity).toFixed(2),
                          )}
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
            </>
          )}
        </article>
      ))}
      </div>
    </>
  );
}
