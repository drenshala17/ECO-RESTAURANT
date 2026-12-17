import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/cron/cleanup-rate-limits/route";
import { isStrongCronSecret } from "@/lib/cron-secret";
import { executeQuery } from "@/lib/db";

vi.mock("@/lib/db", () => ({
  executeQuery: vi.fn(),
}));

const STRONG_CRON_SECRET = "V7m!pQ2#rT9$xL4^nC8@wF1&kH6!zB3d";

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", STRONG_CRON_SECRET);
  vi.mocked(executeQuery).mockReset().mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("rate-limit cleanup cron authorization", () => {
  it("rejects short, repetitive, sequential, and placeholder secrets", () => {
    expect(isStrongCronSecret("short")).toBe(false);
    expect(isStrongCronSecret("a".repeat(40))).toBe(false);
    expect(
      isStrongCronSecret("0123456789abcdef0123456789abcdef"),
    ).toBe(false);
    expect(
      isStrongCronSecret("changeme-please-generate-a-real-secret-value"),
    ).toBe(false);
    expect(isStrongCronSecret(STRONG_CRON_SECRET)).toBe(true);
  });

  it("fails closed for a weak configured secret without exposing it", async () => {
    const weakSecret = "test-secret-should-not-be-returned";
    vi.stubEnv("CRON_SECRET", weakSecret);

    const response = await GET(
      new NextRequest("https://restaurant.example/api/cron/cleanup-rate-limits"),
    );
    const body = await response.text();

    expect(response.status).toBe(503);
    expect(body).not.toContain(weakSecret);
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("rejects missing bearer authorization without querying the database", async () => {
    const response = await GET(
      new NextRequest("https://restaurant.example/api/cron/cleanup-rate-limits"),
    );

    expect(response.status).toBe(401);
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("runs bounded cleanup only after valid bearer authorization", async () => {
    const response = await GET(
      new NextRequest("https://restaurant.example/api/cron/cleanup-rate-limits", {
        headers: { authorization: `Bearer ${STRONG_CRON_SECRET}` },
      }),
    );

    expect(response.status).toBe(200);
    expect(executeQuery).toHaveBeenCalledTimes(1);
    expect(vi.mocked(executeQuery).mock.calls[0]?.[0]).toContain(
      "FOR UPDATE SKIP LOCKED",
    );
  });
});
