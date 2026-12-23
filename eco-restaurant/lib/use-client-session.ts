"use client";

import { useEffect, useState } from "react";

export type ClientSessionUser = {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  role: "client" | "owner";
  delivery_address?: string | null;
};

type SessionResponse = {
  authenticated: boolean;
  user: ClientSessionUser | null;
  googleLinked: boolean;
  error?: string;
};

type LoginResponse = {
  success: boolean;
  googleLinked?: boolean;
  message?: string;
  error?: string;
  user?: ClientSessionUser;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isClientSessionUser(value: unknown): value is ClientSessionUser {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.first_name === "string" &&
    typeof value.last_name === "string" &&
    typeof value.email === "string" &&
    (value.delivery_address === undefined ||
      value.delivery_address === null ||
      typeof value.delivery_address === "string") &&
    (value.role === "client" || value.role === "owner")
  );
}

function isSessionResponse(value: unknown): value is SessionResponse {
  if (
    !isRecord(value) ||
    typeof value.authenticated !== "boolean" ||
    typeof value.googleLinked !== "boolean" ||
    (value.error !== undefined && typeof value.error !== "string")
  ) {
    return false;
  }

  return value.authenticated
    ? isClientSessionUser(value.user)
    : value.user === null && value.googleLinked === false;
}

function isLoginResponse(value: unknown): value is LoginResponse {
  return (
    isRecord(value) &&
    typeof value.success === "boolean" &&
    (value.googleLinked === undefined ||
      typeof value.googleLinked === "boolean") &&
    (value.message === undefined || typeof value.message === "string") &&
    (value.error === undefined || typeof value.error === "string") &&
    (value.user === undefined || isClientSessionUser(value.user))
  );
}

export function useClientSession() {
  const [user, setUser] = useState<ClientSessionUser | null>(null);
  const [googleLinked, setGoogleLinked] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    async function checkSession() {
      try {
        const response = await fetch("/api/klienti/session", {
          cache: "no-store",
          signal: controller.signal,
        });
        const result: unknown = await response.json();

        if (!response.ok || !isSessionResponse(result)) {
          throw new Error("Sesioni nuk mund të verifikohej.");
        }

        setUser(result.authenticated ? result.user : null);
        setGoogleLinked(result.googleLinked);
      } catch {
        if (!controller.signal.aborted) {
          setError("Sesioni nuk mund të verifikohej.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsCheckingSession(false);
        }
      }
    }

    void checkSession();
    return () => controller.abort();
  }, []);

  async function login(email: string, password: string): Promise<boolean> {
    setIsSubmitting(true);
    setError("");

    try {
      const response = await fetch("/api/klienti/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, fjalekalimi: password }),
      });
      const result: unknown = await response.json();

      if (!isLoginResponse(result)) {
        setError("Përgjigjja nga serveri nuk ishte e vlefshme.");
        return false;
      }

      if (
        !response.ok ||
        !result.success ||
        !result.user ||
        typeof result.googleLinked !== "boolean"
      ) {
        setError(result.error ?? "Kyçja nuk mund të përfundohej.");
        return false;
      }

      setUser(result.user);
      setGoogleLinked(result.googleLinked);
      return true;
    } catch {
      setError("Nuk u arrit të kontaktohej serveri. Ju lutemi provoni përsëri.");
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }

  async function logout(): Promise<boolean> {
    setIsSubmitting(true);
    setError("");

    try {
      const response = await fetch("/api/klienti/logout", { method: "POST" });
      const result: unknown = await response.json();

      if (
        !response.ok ||
        !isRecord(result) ||
        result.success !== true
      ) {
        const message =
          isRecord(result) && typeof result.error === "string"
            ? result.error
            : "Dalja nuk mund të përfundohej.";
        setError(message);
        return false;
      }

      setUser(null);
      setGoogleLinked(false);
      return true;
    } catch {
      setError("Nuk u arrit të kontaktohej serveri. Ju lutemi provoni përsëri.");
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }

  return {
    user,
    googleLinked,
    isCheckingSession,
    isSubmitting,
    error,
    login,
    logout,
  };
}
