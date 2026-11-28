"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function StaffLogoutButton() {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function handleLogout() {
    setIsSubmitting(true);
    setError("");

    try {
      const response = await fetch("/api/staf/logout", { method: "POST" });
      const result: unknown = await response.json();

      if (!response.ok || !isRecord(result) || result.success !== true) {
        setError(
          isRecord(result) && typeof result.error === "string"
            ? result.error
            : "Dalja nga sesioni nuk mund të përfundohej.",
        );
        return;
      }

      router.replace("/staf/kyc");
    } catch {
      setError("Nuk u arrit të kontaktohej serveri. Provoni përsëri.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="text-right">
      <button
        type="button"
        onClick={() => void handleLogout()}
        disabled={isSubmitting}
        className="border border-[#c6a15b]/60 px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isSubmitting ? "..." : "Dil"}
      </button>
      {error && (
        <p role="alert" className="mt-2 max-w-56 text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}
