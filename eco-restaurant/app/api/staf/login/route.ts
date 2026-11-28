import bcrypt from "bcrypt";
import { NextResponse, type NextRequest } from "next/server";
import {
  createStaffSession,
  findActiveStaffProfile,
  findLoginUser,
  setStaffSessionCookie,
  type StaffRole,
} from "@/lib/client-session";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStaffRole(value: unknown): value is StaffRole {
  return value === "chef" || value === "owner";
}

export async function POST(request: NextRequest) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Kërkesa duhet të përmbajë JSON të vlefshëm." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!isRecord(body)) {
    return NextResponse.json(
      { success: false, error: "Të dhënat e kyçjes janë të pavlefshme." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password =
    typeof body.fjalekalimi === "string" ? body.fjalekalimi : "";
  const expectedRole = body.expectedRole;

  if (
    !email ||
    email.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !password ||
    Buffer.byteLength(password, "utf8") > 72 ||
    !isStaffRole(expectedRole)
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
      user.role !== expectedRole ||
      !user.password_hash ||
      !(await bcrypt.compare(password, user.password_hash))
    ) {
      return NextResponse.json(
        { success: false, error: "Email-i ose fjalëkalimi është gabim." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }

    const staffProfile = await findActiveStaffProfile(user.id);
    if (!staffProfile) {
      return NextResponse.json(
        { success: false, error: "Email-i ose fjalëkalimi është gabim." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }

    const token = await createStaffSession(user.id);
    const response = NextResponse.json(
      {
        success: true,
        staff: {
          id: user.id,
          first_name: user.first_name,
          last_name: user.last_name,
          email: user.email,
          role: user.role,
          display_name: staffProfile.display_name,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );

    setStaffSessionCookie(response, token);
    return response;
  } catch (error) {
    console.error("Gabim gjatë kyçjes së stafit:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Kyçja e stafit nuk mund të përfundohej. Provoni përsëri më vonë.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
