import { executeQuery } from "@/lib/db";
import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type ServerTimeRow = {
  server_time: unknown;
};

export async function GET(request: NextRequest) {
  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("db-test:ip:minute", ip, 10, 60),
    rateLimitRule("db-test:ip:hour", ip, 60, 3600),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    const rows = await executeQuery<ServerTimeRow>(
      "SELECT NOW() AS server_time",
    );

    return NextResponse.json({
      success: true,
      serverTime: rows[0]?.server_time ?? null,
    });
  } catch {
    return NextResponse.json(
      {
        success: false,
        error:
          "Lidhja me Neon PostgreSQL dështoi. Kontrolloni konfigurimin e DATABASE_URL dhe disponueshmërinë e databazës.",
      },
      { status: 500 },
    );
  }
}
