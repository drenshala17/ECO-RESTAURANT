"use client";

import { useEffect, useState } from "react";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeVapidPublicKey(value: string): ArrayBuffer {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }
  return buffer;
}

async function responseError(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const payload: unknown = await response.json();
    if (isRecord(payload) && typeof payload.error === "string") {
      return payload.error;
    }
  } catch {
    return fallback;
  }

  return fallback;
}

function isIosDevice(): boolean {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function isStandaloneApp(): boolean {
  const navigatorWithStandalone = navigator as Navigator & {
    standalone?: boolean;
  };

  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    navigatorWithStandalone.standalone === true
  );
}

export default function PushNotifications() {
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isChecking, setIsChecking] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;

    async function checkSubscription() {
      if (!("serviceWorker" in navigator)) {
        if (active) {
          setIsChecking(false);
        }
        return;
      }

      try {
        const registration = await navigator.serviceWorker.getRegistration("/");
        const subscription = await registration?.pushManager.getSubscription();
        if (active) {
          setIsSubscribed(Boolean(subscription));
        }
      } catch (error) {
        console.error("Nuk mund të kontrollohej abonimi i njoftimeve:", error);
        if (active) {
          setMessage("Gjendja e njoftimeve nuk mund të kontrollohej.");
        }
      } finally {
        if (active) {
          setIsChecking(false);
        }
      }
    }

    void checkSubscription();
    return () => {
      active = false;
    };
  }, []);

  async function enableNotifications() {
    setMessage("");

    if (
      !("serviceWorker" in navigator) ||
      !("PushManager" in window) ||
      !("Notification" in window)
    ) {
      setMessage("Ky shfletues nuk i mbështet njoftimet push.");
      return;
    }

    if (isIosDevice() && !isStandaloneApp()) {
      setMessage(
        "Në iPhone, shtojeni fillimisht ECO-RESTAURANT në Home Screen dhe pastaj aktivizoni njoftimet.",
      );
      return;
    }

    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    if (!publicKey) {
      setMessage("Çelësi publik VAPID nuk është konfiguruar.");
      return;
    }

    setIsSubmitting(true);
    try {
      const permissionRequest = Notification.requestPermission();
      const registrationRequest = navigator.serviceWorker.register("/sw.js", {
        scope: "/",
      });
      const [permission, registration] = await Promise.all([
        permissionRequest,
        registrationRequest,
      ]);

      if (permission !== "granted") {
        setMessage(
          permission === "denied"
            ? "Leja për njoftime është refuzuar në shfletues. Ndryshojeni te cilësimet e shfletuesit."
            : "Leja për njoftime nuk u dha.",
        );
        return;
      }

      const existingSubscription = await registration.pushManager.getSubscription();
      const subscription =
        existingSubscription ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidPublicKey(publicKey),
        }));

      const response = await fetch("/api/push-subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(subscription.toJSON()),
      });

      if (!response.ok) {
        const errorMessage = await responseError(
          response,
          "Abonimi i njoftimeve nuk mund të ruhej.",
        );
        if (!existingSubscription) {
          try {
            await subscription.unsubscribe();
          } catch (error) {
            console.error(
              "Abonimi i ri push nuk mund të pastrohej pas dështimit:",
              error,
            );
          }
        }
        throw new Error(errorMessage);
      }

      setIsSubscribed(true);
      setMessage("Njoftimet u aktivizuan me sukses në këtë pajisje.");
    } catch (error) {
      console.error("Gabim gjatë aktivizimit të njoftimeve:", error);
      setMessage(
        error instanceof Error
          ? error.message
          : "Njoftimet nuk mund të aktivizoheshin.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function disableNotifications() {
    setMessage("");
    setIsSubmitting(true);

    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();

      if (!subscription) {
        setIsSubscribed(false);
        setMessage("Nuk ka abonim aktiv në këtë pajisje.");
        return;
      }

      const response = await fetch("/api/push-subscriptions", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });

      if (!response.ok) {
        throw new Error(
          await responseError(
            response,
            "Abonimi i njoftimeve nuk mund të çaktivizohej.",
          ),
        );
      }

      await subscription.unsubscribe();
      setIsSubscribed(false);
      setMessage("Njoftimet u çaktivizuan në këtë pajisje.");
    } catch (error) {
      console.error("Gabim gjatë çaktivizimit të njoftimeve:", error);
      setMessage(
        error instanceof Error
          ? error.message
          : "Njoftimet nuk mund të çaktivizoheshin.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={() => {
          void (isSubscribed ? disableNotifications() : enableNotifications());
        }}
        disabled={isChecking || isSubmitting}
        className="border border-[#c6a15b]/60 px-3 py-2 text-[10px] uppercase tracking-[0.12em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] disabled:cursor-not-allowed disabled:opacity-50 sm:text-xs"
      >
        {isChecking
          ? "..."
          : isSubmitting
            ? "Duke ruajtur..."
            : isSubscribed
              ? "Çaktivizo njoftimet"
              : "Aktivizo njoftimet"}
      </button>
      {message && (
        <p
          className="max-w-56 text-[10px] leading-4 text-[#d8d0c3]"
          role="status"
          aria-live="polite"
        >
          {message}
        </p>
      )}
    </div>
  );
}
