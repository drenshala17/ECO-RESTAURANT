import { NextResponse, type NextRequest } from "next/server";
import {
  clearStaffSessionCookie,
  getStaffSessionToken,
  revokeSession,
} from "@/lib/client-session";

export async function POST(request: NextRequest) {
  const token = getStaffSessionToken(request);

  try {
    if (token) {
      await revokeSession(token);
    }

    const response = NextResponse.json(
      { success: true, message: "Dolat nga sesioni i stafit." },
      { headers: { "Cache-Control": "no-store" } },
    );
    clearStaffSessionCookie(response);
    return response;
  } catch (error) {
    console.error("Gabim gjatë daljes së stafit:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Dalja nga sesioni i stafit nuk mund të përfundohej.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
