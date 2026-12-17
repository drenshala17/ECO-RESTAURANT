import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeQuery } from "@/lib/db";
import {
  enforceRateLimit,
  rateLimitRule,
} from "@/lib/rate-limit";

vi.mock("@/lib/db", () => ({
  executeQuery: vi.fn(),
}));

const CLIENT_IP = "203.0.113.42";
const HMAC_SECRET = "test-only-rate-limit-secret-at-least-32-bytes";

function createRequest(ip = CLIENT_IP): Request {
  return new Request("https://restaurant.example/api/test", {
    headers: { "x-forwarded-for": ip },
  });
}

function makeRuleSet(ip: string) {
  return [
    rateLimitRule("test:user:minute", "client-123", 5, 60),
    rateLimitRule("test:ip:minute", ip, 120, 60),
  ];
}

beforeEach(() => {
  vi.stubEnv("RATE_LIMIT_HMAC_SECRET", HMAC_SECRET);
  vi.stubEnv("NODE_ENV", "production");
  vi.mocked(executeQuery).mockReset().mockResolvedValue([
    { allowed: true, retry_after_seconds: 0 },
  ] as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("enforceRateLimit", () => {
  it("sends all quota buckets in one database call without raw identifiers", async () => {
    const response = await enforceRateLimit(createRequest(), makeRuleSet);

    expect(response).toBeNull();
    expect(executeQuery).toHaveBeenCalledTimes(1);

    const [query, params] = vi.mocked(executeQuery).mock.calls[0] ?? [];
    expect(query).toContain("try_consume_api_rate_limits");
    const serializedBuckets = params?.[0];
    expect(typeof serializedBuckets).toBe("string");

    const buckets = JSON.parse(String(serializedBuckets)) as Array<{
      bucket_hash: string;
      capacity: number;
      refill_per_second: number;
      cost: number;
    }>;
    expect(buckets).toHaveLength(2);
    expect(buckets.every((bucket) => /^[0-9a-f]{64}$/.test(bucket.bucket_hash)))
      .toBe(true);
    expect(buckets.map((bucket) => bucket.capacity)).toEqual([5, 120]);
    expect(buckets.every((bucket) => bucket.cost === 1)).toBe(true);
    expect(String(serializedBuckets)).not.toContain(CLIENT_IP);
    expect(String(serializedBuckets)).not.toContain("client-123");
  });

  it("returns 429 with Retry-After and no-store when any quota is exhausted", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      { allowed: false, retry_after_seconds: 23 },
    ] as never);

    const response = await enforceRateLimit(createRequest(), makeRuleSet);

    expect(response?.status).toBe(429);
    expect(response?.headers.get("Retry-After")).toBe("23");
    expect(response?.headers.get("Cache-Control")).toBe("no-store");
  });

  it("fails closed with 503 when database access fails", async () => {
    vi.mocked(executeQuery).mockRejectedValueOnce(new Error("mock failure"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await enforceRateLimit(createRequest(), makeRuleSet);

    expect(response?.status).toBe(503);
    expect(response?.headers.get("Cache-Control")).toBe("no-store");
    expect(executeQuery).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  it("fails closed without configuration or a trusted production IP", async () => {
    vi.stubEnv("RATE_LIMIT_HMAC_SECRET", "");
    const missingSecretResponse = await enforceRateLimit(
      createRequest(),
      makeRuleSet,
    );
    expect(missingSecretResponse?.status).toBe(503);
    expect(executeQuery).not.toHaveBeenCalled();

    vi.stubEnv("RATE_LIMIT_HMAC_SECRET", HMAC_SECRET);
    const missingIpResponse = await enforceRateLimit(
      new Request("https://restaurant.example/api/test"),
      makeRuleSet,
    );
    expect(missingIpResponse?.status).toBe(503);
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("serializes parallel bucket decisions through the atomic database call", async () => {
    type Bucket = {
      bucket_hash: string;
      capacity: number;
      refill_per_second: number;
      cost: number;
    };
    const tokens = new Map<string, number>();
    let tail = Promise.resolve();

    vi.mocked(executeQuery).mockImplementation(async (_query, params) => {
      const buckets = JSON.parse(String(params?.[0])) as Bucket[];
      let release = (): void => {};
      const previous = tail;
      tail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;

      try {
        const allowed = buckets.every(
          (bucket) =>
            (tokens.get(bucket.bucket_hash) ?? bucket.capacity) >= bucket.cost,
        );
        if (!allowed) {
          return [{ allowed: false, retry_after_seconds: 1 }] as never;
        }

        for (const bucket of buckets) {
          const current = tokens.get(bucket.bucket_hash) ?? bucket.capacity;
          tokens.set(bucket.bucket_hash, current - bucket.cost);
        }
        return [{ allowed: true, retry_after_seconds: 0 }] as never;
      } finally {
        release();
      }
    });

    const attempts = await Promise.all(
      Array.from({ length: 10 }, () =>
        enforceRateLimit(createRequest(), (ip) => [
          rateLimitRule("test:parallel", ip, 2, 1_000_000_000),
        ]),
      ),
    );

    expect(attempts.filter((response) => response === null)).toHaveLength(2);
    expect(attempts.filter((response) => response?.status === 429)).toHaveLength(
      8,
    );
    expect(executeQuery).toHaveBeenCalledTimes(10);
  });

  it("does not consume an IP quota when a user quota is exhausted", async () => {
    type Bucket = {
      bucket_hash: string;
      capacity: number;
      refill_per_second: number;
      cost: number;
    };
    const tokens = new Map<string, number>();

    vi.mocked(executeQuery).mockImplementation(async (_query, params) => {
      const buckets = JSON.parse(String(params?.[0])) as Bucket[];
      const allowed = buckets.every(
        (bucket) =>
          (tokens.get(bucket.bucket_hash) ?? bucket.capacity) >= bucket.cost,
      );
      if (!allowed) {
        return [{ allowed: false, retry_after_seconds: 1 }] as never;
      }

      for (const bucket of buckets) {
        const current = tokens.get(bucket.bucket_hash) ?? bucket.capacity;
        tokens.set(bucket.bucket_hash, current - bucket.cost);
      }
      return [{ allowed: true, retry_after_seconds: 0 }] as never;
    });

    const request = createRequest();
    const first = await enforceRateLimit(request, (ip) => [
      rateLimitRule("test:user", "client-a", 1, 1_000_000_000),
      rateLimitRule("test:ip", ip, 2, 1_000_000_000),
    ]);
    const blocked = await enforceRateLimit(request, (ip) => [
      rateLimitRule("test:user", "client-a", 1, 1_000_000_000),
      rateLimitRule("test:ip", ip, 2, 1_000_000_000),
    ]);
    const otherUser = await enforceRateLimit(request, (ip) => [
      rateLimitRule("test:user", "client-b", 1, 1_000_000_000),
      rateLimitRule("test:ip", ip, 2, 1_000_000_000),
    ]);

    expect(first).toBeNull();
    expect(blocked?.status).toBe(429);
    expect(otherUser).toBeNull();
  });
});
