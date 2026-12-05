"use client";

import { useEffect, useState } from "react";

type OwnerOverview = {
  totalOrders: number;
  pendingOrders: number;
  confirmedOrders: number;
  preparingOrders: number;
  readyOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  completedRevenue: string;
};

type OwnerOverviewResponse = {
  success: true;
  statistics: OwnerOverview;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOwnerOverviewResponse(
  value: unknown,
): value is OwnerOverviewResponse {
  if (!isRecord(value) || value.success !== true || !isRecord(value.statistics)) {
    return false;
  }

  const statistics = value.statistics;
  return (
    Number.isInteger(statistics.totalOrders) &&
    Number.isInteger(statistics.pendingOrders) &&
    Number.isInteger(statistics.confirmedOrders) &&
    Number.isInteger(statistics.preparingOrders) &&
    Number.isInteger(statistics.readyOrders) &&
    Number.isInteger(statistics.completedOrders) &&
    Number.isInteger(statistics.cancelledOrders) &&
    typeof statistics.completedRevenue === "string" &&
    Number.isFinite(Number(statistics.completedRevenue))
  );
}

const currencyFormatter = new Intl.NumberFormat("sq-AL", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

type OwnerOverviewStatisticsProps = {
  detailed?: boolean;
};

export default function OwnerOverviewStatistics({
  detailed = false,
}: OwnerOverviewStatisticsProps) {
  const [statistics, setStatistics] = useState<OwnerOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let isActive = true;

    async function loadStatistics() {
      try {
        const response = await fetch("/api/staf/owner/overview", {
          cache: "no-store",
        });
        let payload: unknown;

        try {
          payload = await response.json();
        } catch {
          throw new Error("Përgjigjja për statistikat nuk ishte e vlefshme.");
        }

        if (!response.ok) {
          const message =
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Statistikat nuk mund të ngarkoheshin.";
          throw new Error(message);
        }

        if (!isOwnerOverviewResponse(payload)) {
          throw new Error("Përgjigjja për statistikat nuk ishte e vlefshme.");
        }

        if (isActive) {
          setStatistics(payload.statistics);
          setLoadError("");
        }
      } catch (error) {
        console.error("Gabim gjatë ngarkimit të statistikave të pronarit:", error);
        if (isActive) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Statistikat nuk mund të ngarkoheshin.",
          );
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    }

    void loadStatistics();

    return () => {
      isActive = false;
    };
  }, []);

  if (isLoading) {
    return (
      <p
        className="rounded-2xl border border-dashed border-[#5d5549] px-5 py-6 text-sm text-[#a9a39a]"
        role="status"
      >
        Duke ngarkuar statistikat...
      </p>
    );
  }

  if (loadError || !statistics) {
    return (
      <p
        className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
        role="alert"
      >
        {loadError || "Statistikat nuk mund të ngarkoheshin."}
      </p>
    );
  }

  const statisticCards = detailed
    ? [
        {
          label: "Gjithsej porosi",
          description: "Të gjitha porositë në databazë",
          value: String(statistics.totalOrders),
        },
        {
          label: "Në pritje",
          description: "Porositë me statusin pending",
          value: String(statistics.pendingOrders),
        },
        {
          label: "Të pranuara",
          description: "Porositë me statusin confirmed",
          value: String(statistics.confirmedOrders),
        },
        {
          label: "Në përgatitje",
          description: "Porositë me statusin preparing",
          value: String(statistics.preparingOrders),
        },
        {
          label: "Gati",
          description: "Porositë me statusin ready",
          value: String(statistics.readyOrders),
        },
        {
          label: "Të përfunduara",
          description: "Porositë me statusin completed",
          value: String(statistics.completedOrders),
        },
        {
          label: "Të anuluara",
          description: "Porositë me statusin cancelled",
          value: String(statistics.cancelledOrders),
        },
        {
          label: "Vlera e porosive të përfunduara",
          description: "Shuma e total_amount për porositë completed",
          value: currencyFormatter.format(Number(statistics.completedRevenue)),
        },
      ]
    : [
        {
          label: "Porosi të konfirmuara",
          description: "Porositë me statusin confirmed",
          value: String(statistics.confirmedOrders),
        },
        {
          label: "Në përgatitje",
          description: "Porositë me statusin preparing",
          value: String(statistics.preparingOrders),
        },
        {
          label: "Porosi të përfunduara",
          description: "Porositë me statusin completed",
          value: String(statistics.completedOrders),
        },
        {
          label: "Vlera e porosive të përfunduara",
          description: "Shuma e total_amount për porositë completed",
          value: currencyFormatter.format(Number(statistics.completedRevenue)),
        },
      ];

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {statisticCards.map((statistic) => (
        <article
          key={statistic.label}
          className="rounded-2xl border border-[#4b4439] bg-[#1a1815] p-5 sm:p-6"
        >
          <p className="text-sm leading-5 text-[#d8d0c3]">
            {statistic.label}
          </p>
          <p className="mt-5 min-h-10 text-4xl font-light tracking-tight text-[#f5efe4]">
            {statistic.value}
          </p>
          <p className="mt-3 text-xs leading-5 text-[#8f887e]">
            {statistic.description}
          </p>
        </article>
      ))}
    </div>
  );
}
