import { describe, expect, it } from "vitest";
import { parseRetryAfterSeconds } from "@/lib/retry-after";

describe("parseRetryAfterSeconds", () => {
  it("parses delta-seconds and enforces a positive wait", () => {
    expect(parseRetryAfterSeconds("23")).toBe(23);
    expect(parseRetryAfterSeconds("0")).toBe(1);
  });

  it("parses an HTTP date relative to the supplied clock", () => {
    const now = Date.parse("Tue, 15 Dec 2026 12:00:00 GMT");
    const retryAt = "Tue, 15 Dec 2026 12:00:12 GMT";

    expect(parseRetryAfterSeconds(retryAt, now)).toBe(12);
  });

  it("uses a safe fallback for missing or invalid values", () => {
    expect(parseRetryAfterSeconds(null)).toBe(5);
    expect(parseRetryAfterSeconds("not-a-date")).toBe(5);
  });
});
