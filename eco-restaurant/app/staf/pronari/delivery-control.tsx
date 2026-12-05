"use client";

import { useEffect, useState } from "react";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function DeliveryControl() {
  const [deliveryEnabled, setDeliveryEnabled] = useState<boolean | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let isActive = true;

    async function loadSetting() {
      try {
        const response = await fetch("/api/staf/owner/delivery", {
          cache: "no-store",
        });
        const payload: unknown = await response.json();

        if (
          !response.ok ||
          !isRecord(payload) ||
          payload.success !== true ||
          typeof payload.deliveryEnabled !== "boolean"
        ) {
          const message =
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Konfigurimi i Delivery nuk mund të lexohej.";
          throw new Error(message);
        }

        if (isActive) {
          setDeliveryEnabled(payload.deliveryEnabled);
          setError("");
        }
      } catch (loadError) {
        console.error("Gabim gjatë ngarkimit të konfigurimit të Delivery:", loadError);
        if (isActive) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Konfigurimi i Delivery nuk mund të lexohej.",
          );
        }
      }
    }

    void loadSetting();
    return () => {
      isActive = false;
    };
  }, []);

  async function toggleDelivery() {
    if (deliveryEnabled === null || isSaving) {
      return;
    }

    setIsSaving(true);
    setError("");
    try {
      const response = await fetch("/api/staf/owner/delivery", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryEnabled: !deliveryEnabled }),
      });
      const payload: unknown = await response.json();

      if (
        !response.ok ||
        !isRecord(payload) ||
        payload.success !== true ||
        typeof payload.deliveryEnabled !== "boolean"
      ) {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Konfigurimi i Delivery nuk mund të ruhej.";
        throw new Error(message);
      }

      setDeliveryEnabled(payload.deliveryEnabled);
    } catch (saveError) {
      console.error("Gabim gjatë ruajtjes së konfigurimit të Delivery:", saveError);
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Konfigurimi i Delivery nuk mund të ruhej.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section
      aria-labelledby="delivery-control-heading"
      className="rounded-2xl border border-[#c6a15b]/35 bg-[#1a1815] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-5">
        <div>
          <h2
            id="delivery-control-heading"
            className="text-xl font-medium text-[#f5efe4]"
          >
            Kontrolli global i Delivery
          </h2>
          <p className="mt-2 text-sm leading-6 text-[#a9a39a]">
            Aktivizoni ose çaktivizoni porositë me Delivery për të gjithë klientët.
          </p>
        </div>

        <div className="flex items-center gap-4">
          <span
            className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${
              deliveryEnabled
                ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200"
                : "border-[#5d5549] bg-[#11100e] text-[#c2bbb0]"
            }`}
            role="status"
          >
            {deliveryEnabled === null
              ? "Duke ngarkuar..."
              : deliveryEnabled
                ? "Delivery aktiv"
                : "Delivery joaktiv"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={deliveryEnabled ?? false}
            aria-label="Kontrolli global i Delivery"
            disabled={deliveryEnabled === null || isSaving}
            onClick={() => void toggleDelivery()}
            className="relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border border-[#5d5549] bg-[#11100e] p-1 transition disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span
              className={`size-5 rounded-full transition ${
                deliveryEnabled
                  ? "translate-x-6 bg-[#c6a15b]"
                  : "translate-x-0 bg-[#8b8478]"
              }`}
            />
          </button>
        </div>
      </div>

      {isSaving && (
        <p className="mt-4 text-xs text-[#a9a39a]" role="status">
          Duke ruajtur ndryshimin...
        </p>
      )}
      {error && (
        <p
          className="mt-4 rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-sm text-red-200"
          role="alert"
        >
          {error}
        </p>
      )}
    </section>
  );
}
