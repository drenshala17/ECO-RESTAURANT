import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GET,
  PATCH,
} from "@/app/api/staf/orders/route";
import { executeQuery } from "@/lib/db";
import {
  findAndRenewStaffSession,
  getStaffSessionToken,
} from "@/lib/client-session";
import { enforceRateLimit } from "@/lib/rate-limit";

vi.mock("@/lib/db", () => ({
  executeQuery: vi.fn(),
}));

vi.mock("@/lib/client-session", () => ({
  findAndRenewStaffSession: vi.fn(),
  getStaffSessionToken: vi.fn(),
}));

vi.mock("@/lib/web-push", () => ({
  sendOrderStatusPush: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(async () => null),
  rateLimitRule: vi.fn(
    (
      scope: string,
      subject: string,
      capacity: number,
      windowSeconds: number,
    ) => ({
      scope,
      subject,
      capacity,
      refillPerSecond: capacity / windowSeconds,
    }),
  ),
}));

const STAFF_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

beforeEach(() => {
  vi.mocked(executeQuery).mockReset().mockResolvedValue([]);
  vi.mocked(getStaffSessionToken).mockReturnValue("test-staff-session");
  vi.mocked(findAndRenewStaffSession).mockResolvedValue({
    id: STAFF_ID,
    first_name: "Test",
    last_name: "Chef",
    email: "chef@example.invalid",
    role: "chef",
    display_name: "Test Chef",
  });
  vi.mocked(enforceRateLimit).mockReset().mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("staff order rate limiting", () => {
  it("keeps the active-order polling GET outside the mutation limiter", async () => {
    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/orders"),
    );

    expect(response.status).toBe(200);
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it("stops a PATCH at 429 before any order database write", async () => {
    vi.mocked(enforceRateLimit).mockResolvedValueOnce(
      NextResponse.json(
        { success: false, error: "Rate limited." },
        { status: 429, headers: { "Retry-After": "30" } },
      ),
    );

    const response = await PATCH(
      new NextRequest("https://restaurant.example/api/staf/orders", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          orderId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          status: "confirmed",
        }),
      }),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(enforceRateLimit).toHaveBeenCalledTimes(1);
    expect(executeQuery).not.toHaveBeenCalled();
  });
});
