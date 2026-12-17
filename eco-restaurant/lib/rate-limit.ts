import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { executeQuery } from "@/lib/db";

type RateLimitRow = {
  allowed: boolean;
  retry_after_seconds: number | string;
};

export type RateLimitRule = {
  scope: string;
  subject: string;
  capacity: number;
  refillPerSecond: number;
};

export function rateLimitRule(
  scope: string,
  subject: string,
  capacity: number,
  windowSeconds: number,
): RateLimitRule {
  return {
    scope,
    subject,
    capacity,
    refillPerSecond: capacity / windowSeconds,
  };
}

export function getTrustedVercelIp(request: Request): string {
  // Trust this header only behind Vercel's controlled proxy, which must overwrite it.
  const forwardedFor = request.headers.get("x-forwarded-for")?.trim();

  if (!forwardedFor && process.env.NODE_ENV === "development") {
    return "127.0.0.1";
  }

  if (!forwardedFor || forwardedFor.includes(",") || isIP(forwardedFor) === 0) {
    throw new Error("Trusted Vercel client IP is unavailable.");
  }

  return forwardedFor;
}

function rateLimitResponse(
  status: number,
  error: string,
  retryAfter?: number,
): NextResponse {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
  };
  if (retryAfter !== undefined) {
    headers["Retry-After"] = String(retryAfter);
  }

  return NextResponse.json({ success: false, error }, { status, headers });
}

export async function enforceRateLimit(
  request: Request,
  createRules: (trustedIp: string) => RateLimitRule[],
): Promise<NextResponse | null> {
  try {
    const secret = process.env.RATE_LIMIT_HMAC_SECRET;
    if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
      throw new Error("Rate limit HMAC secret is missing or too short.");
    }

    const trustedIp = getTrustedVercelIp(request);
    const rules = createRules(trustedIp);
    if (rules.length === 0) {
      throw new Error("No rate limit rules were provided.");
    }

    const buckets = rules.map((rule) => {
      if (
        !rule.scope ||
        !rule.subject ||
        !Number.isFinite(rule.capacity) ||
        rule.capacity <= 0 ||
        !Number.isFinite(rule.refillPerSecond) ||
        rule.refillPerSecond <= 0
      ) {
        throw new Error("A rate limit rule is invalid.");
      }

      return {
        bucket_hash: createHmac("sha256", secret)
          .update(`${rule.scope}\0${rule.subject}`)
          .digest("hex"),
        capacity: rule.capacity,
        refill_per_second: rule.refillPerSecond,
        cost: 1,
      };
    });

    const rows = await executeQuery<RateLimitRow>(
      `SELECT allowed, retry_after_seconds
       FROM try_consume_api_rate_limits($1::jsonb)`,
      [JSON.stringify(buckets)],
    );
    const result = rows[0];
    if (!result || typeof result.allowed !== "boolean") {
      throw new Error("Rate limit decision was not returned by the database.");
    }

    const retryAfter = Number(result.retry_after_seconds);
    if (!Number.isInteger(retryAfter) || retryAfter < 0) {
      throw new Error("Rate limit retry duration is invalid.");
    }

    if (!result.allowed) {
      return rateLimitResponse(
        429,
        "Shumë kërkesa. Ju lutemi provoni përsëri më vonë.",
        Math.max(1, retryAfter),
      );
    }

    return null;
  } catch (error) {
    const reason =
      error instanceof Error ? error.name : "UnknownRateLimitError";
    console.error("Rate limiter unavailable:", reason);
    return rateLimitResponse(
      503,
      "Shërbimi nuk mund ta përpunojë kërkesën tani.",
      5,
    );
  }
}
