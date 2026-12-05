"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useClientSession } from "@/lib/use-client-session";

type OrderStatus =
  | "pending"
  | "confirmed"
  | "preparing"
  | "ready"
  | "completed"
  | "cancelled";

type FulfillmentType = "standard" | "delivery";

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
    value.items.every(
      (item) =>
        isRecord(item) &&
        typeof item.dishName === "string" &&
        typeof item.quantity === "number" &&
        typeof item.unitPrice === "string",
    )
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

export default function ClientOrdersPage() {
  const session = useClientSession();
  const [orders, setOrders] = useState<ClientOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    if (session.isCheckingSession) {
      return;
    }

    if (!session.user || session.user.role !== "client") {
      return;
    }

    const controller = new AbortController();

    async function loadOrders() {
      try {
        const response = await fetch("/api/orders", {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload: unknown = await response.json();

        if (!response.ok) {
          const message =
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Historiku i porosive nuk mund të ngarkohej.";
          throw new Error(message);
        }

        if (
          !isRecord(payload) ||
          payload.success !== true ||
          !Array.isArray(payload.orders) ||
          !payload.orders.every(isClientOrder)
        ) {
          throw new Error("Përgjigjja për historikun nuk ishte e vlefshme.");
        }

        setOrders(payload.orders);
        setLoadError("");
      } catch (error) {
        if (!controller.signal.aborted) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Historiku i porosive nuk mund të ngarkohej.",
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }

    void loadOrders();

    return () => controller.abort();
  }, [session.isCheckingSession, session.user]);

  return (
    <main className="min-h-screen bg-[#11100e] px-5 py-8 text-[#f5efe4] sm:px-8 sm:py-12">
      <div className="mx-auto max-w-4xl">
        <Link
          href="/"
          className="inline-flex rounded-lg border border-[#c6a15b]/60 px-4 py-2 text-sm text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e]"
        >
          Kthehu te menyja
        </Link>

        <header className="mt-8 border-b border-[#c6a15b]/20 pb-5">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-[#c6a15b]">
            ECO-RESTAURANT
          </p>
          <h1 className="mt-3 text-3xl font-light sm:text-4xl">
            Historiku i porosive
          </h1>
        </header>

        {session.isCheckingSession ||
        (session.user?.role === "client" && isLoading) ? (
          <p className="mt-6 rounded-xl border border-dashed border-[#5d5549] px-5 py-6 text-sm text-[#a9a39a]">
            Duke ngarkuar historikun...
          </p>
        ) : !session.user || session.user.role !== "client" ? (
          <p className="mt-6 rounded-xl border border-[#4b4439] bg-[#1a1815] px-5 py-6 text-sm text-[#d8d0c3]">
            Kyçuni si klient për të parë historikun e porosive.
          </p>
        ) : loadError ? (
          <p
            className="mt-6 rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
            role="alert"
          >
            {loadError}
          </p>
        ) : orders.length === 0 ? (
          <p className="mt-6 rounded-xl border border-dashed border-[#5d5549] px-5 py-6 text-sm text-[#a9a39a]">
            Nuk keni bërë ende porosi.
          </p>
        ) : (
          <div className="mt-6 space-y-4">
            {orders.map((order) => (
              <article
                key={order.orderNumber}
                className="rounded-2xl border border-[#4b4439] bg-[#1a1815] p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs uppercase tracking-[0.16em] text-[#a9a39a]">
                      Numri i porosisë
                    </p>
                    <p className="mt-1 font-mono text-base text-[#f5efe4]">
                      Porosia #{order.orderNumber}
                    </p>
                  </div>
                  <span className="rounded-full border border-[#c6a15b]/50 bg-[#c6a15b]/10 px-3 py-1 text-xs text-[#d8b976]">
                    {statusLabels[order.status]}
                  </span>
                </div>

                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-[#a9a39a]">Data dhe ora</dt>
                    <dd className="mt-1 text-[#f5efe4]">
                      {formatDateTime(order.createdAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#a9a39a]">Mënyra</dt>
                    <dd className="mt-1 text-[#f5efe4]">
                      {fulfillmentLabels[order.fulfillmentType]}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#a9a39a]">Totali</dt>
                    <dd className="mt-1 font-semibold text-[#c6a15b]">
                      {formatCurrency(order.totalAmount)}
                    </dd>
                  </div>
                </dl>
                <div className="mt-4 border-t border-[#3b3731] pt-3">
                  <p className="mb-2 text-xs text-[#a9a39a]">Ushqimet</p>
                  {order.items.length > 0 ? (
                    <ul className="space-y-1 text-sm text-[#f5efe4]">
                      {order.items.map((item, index) => (
                        <li key={`${item.dishName}-${index}`}>
                          {item.dishName} × {item.quantity}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-[#a9a39a]">
                      Nuk ka artikuj në këtë porosi.
                    </p>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
