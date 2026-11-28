"use client";

import { type FormEvent, useState } from "react";

export type RegistrationFields = {
  emri: string;
  mbiemri: string;
  email: string;
  fjalekalimi: string;
  konfirmimi: string;
};

type RegistrationField = keyof RegistrationFields;
type RegistrationErrors = Partial<Record<RegistrationField, string>>;
type ApiField = Exclude<RegistrationField, "konfirmimi">;
type RegistrationResponse = {
  success: boolean;
  message?: string;
  error?: string;
  fieldErrors?: Partial<Record<ApiField, string>>;
};

const initialForm: RegistrationFields = {
  emri: "",
  mbiemri: "",
  email: "",
  fjalekalimi: "",
  konfirmimi: "",
};

function isRegistrationResponse(value: unknown): value is RegistrationResponse {
  if (
    typeof value !== "object" ||
    value === null ||
    !("success" in value) ||
    typeof value.success !== "boolean"
  ) {
    return false;
  }

  if (
    ("message" in value && typeof value.message !== "string") ||
    ("error" in value && typeof value.error !== "string")
  ) {
    return false;
  }

  if (!("fieldErrors" in value) || value.fieldErrors === undefined) {
    return true;
  }

  if (
    typeof value.fieldErrors !== "object" ||
    value.fieldErrors === null ||
    Array.isArray(value.fieldErrors)
  ) {
    return false;
  }

  return Object.entries(value.fieldErrors).every(
    ([field, message]) =>
      ["emri", "mbiemri", "email", "fjalekalimi"].includes(field) &&
      typeof message === "string",
  );
}

export function useClientRegistration(onSuccess?: () => void) {
  const [form, setForm] = useState<RegistrationFields>(initialForm);
  const [errors, setErrors] = useState<RegistrationErrors>({});
  const [submissionMessage, setSubmissionMessage] = useState("");
  const [submissionStatus, setSubmissionStatus] = useState<
    "idle" | "success" | "error"
  >("idle");
  const [isSubmitting, setIsSubmitting] = useState(false);

  function handleChange(field: RegistrationField, value: string) {
    setForm((currentForm) => ({ ...currentForm, [field]: value }));
    setErrors((currentErrors) => ({ ...currentErrors, [field]: undefined }));
    setSubmissionMessage("");
    setSubmissionStatus("idle");
  }

  function validateForm() {
    const nextErrors: RegistrationErrors = {};

    if (!form.emri.trim()) {
      nextErrors.emri = "Ju lutemi shkruani emrin.";
    }

    if (!form.mbiemri.trim()) {
      nextErrors.mbiemri = "Ju lutemi shkruani mbiemrin.";
    }

    if (!form.email.trim()) {
      nextErrors.email = "Ju lutemi shkruani email-in.";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
      nextErrors.email = "Ju lutemi vendosni një email të vlefshëm.";
    }

    if (!form.fjalekalimi) {
      nextErrors.fjalekalimi = "Ju lutemi vendosni një fjalëkalim.";
    }

    if (!form.konfirmimi) {
      nextErrors.konfirmimi = "Ju lutemi konfirmoni fjalëkalimin.";
    } else if (form.fjalekalimi !== form.konfirmimi) {
      nextErrors.konfirmimi = "Fjalëkalimet nuk përputhen.";
    }

    return nextErrors;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validateForm();
    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      setSubmissionMessage("");
      setSubmissionStatus("idle");
      return;
    }

    setIsSubmitting(true);
    setSubmissionMessage("");
    setSubmissionStatus("idle");

    try {
      const response = await fetch("/api/klienti/regjistrimi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          emri: form.emri,
          mbiemri: form.mbiemri,
          email: form.email,
          fjalekalimi: form.fjalekalimi,
        }),
      });

      const result: unknown = await response.json();
      if (!isRegistrationResponse(result)) {
        setSubmissionMessage("Përgjigjja nga serveri nuk ishte e vlefshme.");
        setSubmissionStatus("error");
        return;
      }

      if (!response.ok || !result.success) {
        setErrors((currentErrors) => ({
          ...currentErrors,
          ...result.fieldErrors,
        }));
        setSubmissionMessage(
          result.error ?? "Regjistrimi nuk mund të përfundohej.",
        );
        setSubmissionStatus("error");
        return;
      }

      setSubmissionMessage(result.message ?? "Llogaria u krijua me sukses.");
      setSubmissionStatus("success");
      setForm(initialForm);
      onSuccess?.();
    } catch {
      setSubmissionMessage(
        "Nuk u arrit të kontaktohej serveri. Ju lutemi provoni përsëri.",
      );
      setSubmissionStatus("error");
    } finally {
      setIsSubmitting(false);
    }
  }

  return {
    form,
    errors,
    submissionMessage,
    submissionStatus,
    isSubmitting,
    handleChange,
    handleSubmit,
  };
}
