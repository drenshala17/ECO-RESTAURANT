import { NextResponse, type NextRequest } from "next/server";
import {
  clearSessionCookie,
  getSessionToken,
  revokeClientSession,
} from "@/lib/client-session";

export async function POST(request: NextRequest) {
  const token = getSessionToken(request);

  try {
    if (token) {
      await revokeClientSession(token);
    }

    const response = NextResponse.json(
      { success: true, message: "Dolat me sukses." },
      { headers: { "Cache-Control": "no-store" } },
    );
    clearSessionCookie(response);
    return response;
  } catch (error) {
    console.error("Gabim gjatë daljes së klientit:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Dalja nuk mund të përfundohej. Provoni përsëri.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
