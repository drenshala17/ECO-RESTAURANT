import bcrypt from "bcrypt";
import { NextResponse, type NextRequest } from "next/server";
import {
  createClientSession,
  findLoginUser,
  hasGoogleAccountLink,
  setSessionCookie,
} from "@/lib/client-session";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: NextRequest) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    const rateLimitResponse = await enforceRateLimit(request, (ip) => [
      rateLimitRule("login:ip:10min", ip, 60, 600),
      rateLimitRule("login:ip:hour", ip, 300, 3600),
    ]);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }

    return NextResponse.json(
      { success: false, error: "Kërkesa duhet të përmbajë JSON të vlefshëm." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!isRecord(body)) {
    const rateLimitResponse = await enforceRateLimit(request, (ip) => [
      rateLimitRule("login:ip:10min", ip, 60, 600),
      rateLimitRule("login:ip:hour", ip, 300, 3600),
    ]);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }

    return NextResponse.json(
      { success: false, error: "Të dhënat e kyçjes janë të pavlefshme." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const email =
    typeof body.email === "string"
      ? body.email.trim().toLowerCase()
      : "";
  const rateLimitEmail = email.slice(0, 255);

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("login:ip:10min", ip, 60, 600),
    rateLimitRule("login:ip:hour", ip, 300, 3600),
    ...(rateLimitEmail
      ? [
          rateLimitRule(
            "login:ip-email:15min",
            `${ip}\0${rateLimitEmail}`,
            10,
            900,
          ),
        ]
      : []),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  const password =
    typeof body.fjalekalimi === "string" ? body.fjalekalimi : "";

  if (
    !email ||
    email.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !password ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    return NextResponse.json(
      { success: false, error: "Email-i ose fjalëkalimi është i pavlefshëm." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const user = await findLoginUser(email);
    if (
      !user ||
      !user.is_active ||
      !user.password_hash ||
      (user.role !== "client" && user.role !== "owner") ||
      !(await bcrypt.compare(password, user.password_hash))
    ) {
      return NextResponse.json(
        { success: false, error: "Email-i ose fjalëkalimi është gabim." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }

    const googleLinked = await hasGoogleAccountLink(user.id);
    const token = await createClientSession(user.id);
    const response = NextResponse.json(
      {
        success: true,
        message: "Kyçja u krye me sukses.",
        googleLinked,
        user: {
          id: user.id,
          first_name: user.first_name,
          last_name: user.last_name,
          email: user.email,
          role: user.role,
          delivery_address: user.delivery_address ?? null,
        },
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );

    setSessionCookie(response, token);
    return response;
  } catch (error) {
    console.error("Gabim gjatë kyçjes së klientit:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Kyçja nuk mund të përfundohej. Provoni përsëri më vonë.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
