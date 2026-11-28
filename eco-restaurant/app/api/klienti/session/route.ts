import { NextResponse, type NextRequest } from "next/server";
import {
  clearSessionCookie,
  findAndRenewClientSession,
  getSessionToken,
  hasGoogleAccountLink,
  setSessionCookie,
} from "@/lib/client-session";

export async function GET(request: NextRequest) {
  const token = getSessionToken(request);

  if (!token) {
    const response = NextResponse.json(
      { authenticated: false, user: null, googleLinked: false },
      { headers: { "Cache-Control": "no-store" } },
    );
    clearSessionCookie(response);
    return response;
  }

  try {
    const user = await findAndRenewClientSession(token);
    const googleLinked = user
      ? await hasGoogleAccountLink(user.id)
      : false;
    const response = NextResponse.json(
      { authenticated: Boolean(user), user, googleLinked },
      { headers: { "Cache-Control": "no-store" } },
    );

    if (user) {
      setSessionCookie(response, token);
    } else {
      clearSessionCookie(response);
    }

    return response;
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit:", error);
    return NextResponse.json(
      {
        authenticated: false,
        user: null,
        error: "Sesioni nuk mund të verifikohej.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
