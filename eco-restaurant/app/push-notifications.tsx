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
  const [preference, setPreference] = useState<boolean | null>(null);
  const [isCheckingPreference, setIsCheckingPreference] = useState(true);
  const [showPreferencePrompt, setShowPreferencePrompt] = useState(false);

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

  useEffect(() => {
    let active = true;

    async function checkPreference() {
      try {
        const response = await fetch("/api/klienti/notification-preference", {
          cache: "no-store",
        });
        const payload: unknown = await response.json();

        if (
          !response.ok ||
          !isRecord(payload) ||
          payload.success !== true ||
          (payload.preference !== null &&
            typeof payload.preference !== "boolean")
        ) {
          const errorMessage =
            isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "Preferenca e njoftimeve nuk mund të lexohej.";
          throw new Error(errorMessage);
        }

        if (active) {
          setPreference(payload.preference);
          setShowPreferencePrompt(payload.preference === null);
        }
      } catch (error) {
        console.error("Preferenca e njoftimeve nuk mund të kontrollohej:", error);
        if (active) {
          setMessage(
            error instanceof Error
              ? error.message
              : "Preferenca e njoftimeve nuk mund të lexohej.",
          );
        }
      } finally {
        if (active) {
          setIsCheckingPreference(false);
        }
      }
    }

    void checkPreference();
    return () => {
      active = false;
    };
  }, []);

  async function savePreference(enabled: boolean): Promise<void> {
    const response = await fetch("/api/klienti/notification-preference", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    });

    if (!response.ok) {
      throw new Error(
        await responseError(
          response,
          "Preferenca e njoftimeve nuk mund të ruhej.",
        ),
      );
    }

    setPreference(enabled);
  }

  async function enableNotifications() {
    setMessage("");
    const preferenceRequest = savePreference(true);
    setIsSubmitting(true);

    try {
      if (
        !("serviceWorker" in navigator) ||
        !("PushManager" in window) ||
        !("Notification" in window)
      ) {
        await preferenceRequest;
        setShowPreferencePrompt(false);
        setMessage("Ky shfletues nuk i mbështet njoftimet push.");
        return;
      }

      if (isIosDevice() && !isStandaloneApp()) {
        await preferenceRequest;
        setShowPreferencePrompt(false);
        setMessage(
          "Në iPhone, shtojeni fillimisht ECO-RESTAURANT në Home Screen dhe pastaj aktivizoni njoftimet.",
        );
        return;
      }

      const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!publicKey) {
        await preferenceRequest;
        setShowPreferencePrompt(false);
        setMessage("Çelësi publik VAPID nuk është konfiguruar.");
        return;
      }

      const permissionRequest = Notification.requestPermission();
      const registrationRequest = navigator.serviceWorker.register("/sw.js", {
        scope: "/",
      });
      const [permission, registration] = await Promise.all([
        permissionRequest,
        registrationRequest,
        preferenceRequest,
      ]);
      setShowPreferencePrompt(false);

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
      await savePreference(false);
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();

      if (!subscription) {
        setIsSubscribed(false);
        setMessage("Njoftimet u çaktivizuan për këtë llogari.");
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
      setMessage("Njoftimet u çaktivizuan për këtë llogari.");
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

  async function chooseNotNow() {
    setMessage("");
    setIsSubmitting(true);

    try {
      await savePreference(false);
      setShowPreferencePrompt(false);
    } catch (error) {
      console.error("Preferenca e njoftimeve nuk mund të ruhej:", error);
      setMessage(
        error instanceof Error
          ? error.message
          : "Preferenca e njoftimeve nuk mund të ruhej.",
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
          void (preference === true && isSubscribed
            ? disableNotifications()
            : enableNotifications());
        }}
        disabled={isChecking || isCheckingPreference || isSubmitting}
        className="whitespace-nowrap border border-[#c6a15b]/60 px-2 py-2 text-[10px] uppercase tracking-[0.08em] text-[#c6a15b] transition hover:bg-[#c6a15b] hover:text-[#11100e] disabled:cursor-not-allowed disabled:opacity-50 sm:px-3 sm:text-xs sm:tracking-[0.12em]"
      >
        {isChecking || isCheckingPreference
          ? "..."
          : isSubmitting
            ? (
                <>
                  <span className="sm:hidden">Ruhet...</span>
                  <span className="hidden sm:inline">Duke ruajtur...</span>
                </>
              )
            : preference === true && isSubscribed
              ? (
                  <>
                    <span className="sm:hidden">Çaktivizo</span>
                    <span className="hidden sm:inline">Çaktivizo njoftimet</span>
                  </>
                )
              : (
                  <>
                    <span className="sm:hidden">Aktivizo</span>
                    <span className="hidden sm:inline">Aktivizo njoftimet</span>
                  </>
                )}
      </button>
      {showPreferencePrompt && !isCheckingPreference && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="notification-preference-title"
            className="w-full max-w-md rounded-2xl border border-[#c6a15b]/50 bg-[#171512] p-6 shadow-2xl"
          >
            <h2
              id="notification-preference-title"
              className="text-lg font-medium text-[#f5efe4]"
            >
              A dëshiron t&apos;i aktivizosh njoftimet për porositë e tua?
            </h2>
            <p className="mt-2 text-sm leading-6 text-[#a9a39a]">
              Mund ta ndryshosh këtë zgjedhje më vonë nga kontrolli i
              njoftimeve.
            </p>
            {message && (
              <p
                className="mt-3 text-sm text-red-200"
                role="alert"
                aria-live="polite"
              >
                {message}
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-3">
              <button
                type="button"
                onClick={() => void chooseNotNow()}
                disabled={isSubmitting}
                className="rounded-lg border border-[#5d5549] px-4 py-2 text-sm text-[#d8d0c3] hover:border-[#c6a15b] disabled:opacity-50"
              >
                Jo tani
              </button>
              <button
                type="button"
                onClick={() => void enableNotifications()}
                disabled={isSubmitting}
                className="rounded-lg bg-[#c6a15b] px-4 py-2 text-sm font-semibold text-[#11100e] hover:bg-[#d8b976] disabled:opacity-50"
              >
                {isSubmitting ? "Duke ruajtur..." : "Aktivizo"}
              </button>
            </div>
          </section>
        </div>
      )}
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
