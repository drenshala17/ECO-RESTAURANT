import { NextRequest, NextResponse } from "next/server";
import {
  createGoogleAuthorizationRequest,
  getGoogleAppOrigin,
  getGoogleReturnUrl,
  isValidDishId,
  setGoogleOAuthCookie,
} from "@/lib/google-oauth";
import {
  findAndRenewClientSession,
  getSessionToken,
} from "@/lib/client-session";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

function redirectWithResult(
  dishId: string | null,
  result: string,
): NextResponse {
  return NextResponse.redirect(getGoogleReturnUrl(dishId, result), 302);
}

async function beginGoogleOAuth(
  request: NextRequest,
  intent: "login" | "link",
): Promise<NextResponse> {
  const requestedDishId = request.nextUrl.searchParams.get("dish");
  const dishId = isValidDishId(requestedDishId) ? requestedDishId : null;

  try {
    let linkedUserId: string | null = null;
    if (intent === "link") {
      const sessionToken = getSessionToken(request);
      const user = sessionToken
        ? await findAndRenewClientSession(sessionToken)
        : null;
      if (!user) {
        return redirectWithResult(dishId, "link_required");
      }
      linkedUserId = user.id;
    }

    const rateLimitResponse = await enforceRateLimit(request, (ip) => [
      rateLimitRule("google-oauth:ip:10min", ip, 20, 600),
      rateLimitRule("google-oauth:ip:hour", ip, 100, 3600),
      ...(linkedUserId
        ? [
            rateLimitRule(
              "google-oauth:user:10min",
              linkedUserId,
              10,
              600,
            ),
            rateLimitRule(
              "google-oauth:user:hour",
              linkedUserId,
              60,
              3600,
            ),
          ]
        : []),
    ]);
    if (rateLimitResponse) {
      return rateLimitResponse;
    }

    const { authorizationUrl, transaction } =
      await createGoogleAuthorizationRequest(intent, dishId);
    const response = NextResponse.redirect(authorizationUrl, 302);
    response.headers.set("Cache-Control", "no-store");
    setGoogleOAuthCookie(response, transaction);
    return response;
  } catch (error) {
    console.error("Gabim gjatë nisjes së kyçjes me Google:", error);

    try {
      return redirectWithResult(dishId, "failed");
    } catch (redirectError) {
      console.error("Nuk u krijua ridrejtimi pas gabimit të Google OAuth:", redirectError);
      return NextResponse.json(
        { error: "Kyçja me Google nuk mund të niste. Kontrolloni konfigurimin e serverit." },
        { status: 500, headers: { "Cache-Control": "no-store" } },
      );
    }
  }
}

export async function GET(request: NextRequest) {
  const intent = request.nextUrl.searchParams.get("intent");
  if (intent && intent !== "login") {
    return NextResponse.json(
      { error: "Kërkesa për kyçje me Google është e pavlefshme." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  return beginGoogleOAuth(request, "login");
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) {
    return NextResponse.json(
      { error: "Origjina e kërkesës për lidhjen me Google mungon." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    if (new URL(origin).origin !== getGoogleAppOrigin()) {
      return NextResponse.json(
        { error: "Origjina e kërkesës për lidhjen me Google nuk lejohet." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
  } catch (error) {
    console.error("Origjina e kërkesës për lidhjen me Google është e pavlefshme:", error);
    return NextResponse.json(
      { error: "Kërkesa për lidhjen me Google nuk është e vlefshme." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  return beginGoogleOAuth(request, "link");
}
