import { NextResponse } from "next/server";
import bcrypt from "bcrypt";
import { executeQuery } from "@/lib/db";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type RegistrationField = "emri" | "mbiemri" | "email" | "fjalekalimi";
type RegistrationErrors = Partial<Record<RegistrationField, string>>;
type DatabaseUserId = {
  id: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    const rateLimitResponse = await enforceRateLimit(request, (ip) => [
      rateLimitRule("registration:ip:hour", ip, 10, 3600),
      rateLimitRule("registration:ip:day", ip, 30, 86400),
    ]);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }

    return NextResponse.json(
      { success: false, error: "Kërkesa duhet të përmbajë JSON të vlefshëm." },
      { status: 400 },
    );
  }

  if (!isRecord(body)) {
    const rateLimitResponse = await enforceRateLimit(request, (ip) => [
      rateLimitRule("registration:ip:hour", ip, 10, 3600),
      rateLimitRule("registration:ip:day", ip, 30, 86400),
    ]);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }

    return NextResponse.json(
      { success: false, error: "Të dhënat e regjistrimit janë të pavlefshme." },
      { status: 400 },
    );
  }

  const firstName = typeof body.emri === "string" ? body.emri.trim() : "";
  const lastName = typeof body.mbiemri === "string" ? body.mbiemri.trim() : "";
  const email =
    typeof body.email === "string"
      ? body.email.trim().toLowerCase()
      : "";
  const rateLimitEmail = email.slice(0, 255);
  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("registration:ip:hour", ip, 10, 3600),
    rateLimitRule("registration:ip:day", ip, 30, 86400),
    ...(rateLimitEmail
      ? [
          rateLimitRule(
            "registration:ip-email:hour",
            `${ip}\0${rateLimitEmail}`,
            5,
            3600,
          ),
        ]
      : []),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const password =
    typeof body.fjalekalimi === "string" ? body.fjalekalimi : "";
  const fieldErrors: RegistrationErrors = {};

  if (!firstName) {
    fieldErrors.emri = "Ju lutemi shkruani emrin.";
  } else if (firstName.length > 100) {
    fieldErrors.emri = "Emri nuk mund të jetë më i gjatë se 100 karaktere.";
  }

  if (!lastName) {
    fieldErrors.mbiemri = "Ju lutemi shkruani mbiemrin.";
  } else if (lastName.length > 100) {
    fieldErrors.mbiemri = "Mbiemri nuk mund të jetë më i gjatë se 100 karaktere.";
  }

  if (!email) {
    fieldErrors.email = "Ju lutemi shkruani email-in.";
  } else if (
    email.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    fieldErrors.email = "Ju lutemi vendosni një email të vlefshëm.";
  }

  if (Array.from(password).length < 8) {
    fieldErrors.fjalekalimi = "Fjalëkalimi duhet të ketë të paktën 8 karaktere.";
  } else if (Buffer.byteLength(password, "utf8") > 72) {
    fieldErrors.fjalekalimi =
      "Fjalëkalimi nuk mund të kalojë 72 bajte për shkak të kufizimit të bcrypt.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return NextResponse.json(
      {
        success: false,
        error: "Kontrolloni të dhënat e formularit.",
        fieldErrors,
      },
      { status: 400 },
    );
  }

  try {
    const existingUsers = await executeQuery<DatabaseUserId>(
      "SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1",
      [email],
    );

    if (existingUsers.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: "Ky email është i regjistruar tashmë.",
          fieldErrors: { email: "Ky email është i regjistruar tashmë." },
        },
        { status: 409 },
      );
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await executeQuery<DatabaseUserId>(
      `INSERT INTO users (first_name, last_name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'client')
       RETURNING id`,
      [firstName, lastName, email, passwordHash],
    );

    return NextResponse.json(
      { success: true, message: "Llogaria u krijua me sukses." },
      { status: 201 },
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        {
          success: false,
          error: "Ky email është i regjistruar tashmë.",
          fieldErrors: { email: "Ky email është i regjistruar tashmë." },
        },
        { status: 409 },
      );
    }

    console.error("Gabim gjatë regjistrimit të klientit:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Regjistrimi nuk mund të përfundohej. Provoni përsëri më vonë.",
      },
      { status: 500 },
    );
  }
}
