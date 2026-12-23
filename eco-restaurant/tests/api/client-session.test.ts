import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/klienti/session/route";
import {
  findAndRenewClientSession,
  getSessionToken,
  hasGoogleAccountLink,
  setSessionCookie,
} from "@/lib/client-session";

vi.mock("@/lib/client-session", () => ({
  clearSessionCookie: vi.fn(),
  findAndRenewClientSession: vi.fn(),
  getSessionToken: vi.fn(),
  hasGoogleAccountLink: vi.fn(),
  setSessionCookie: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(getSessionToken).mockReturnValue("test-session-token");
  vi.mocked(findAndRenewClientSession).mockResolvedValue({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    first_name: "Test",
    last_name: "Client",
    email: "client@example.invalid",
    role: "client",
    delivery_address: "15 Rruga e Testit",
  });
  vi.mocked(hasGoogleAccountLink).mockResolvedValue(false);
});

describe("GET /api/klienti/session", () => {
  it("returns the saved delivery address for checkout autofill", async () => {
    const response = await GET(
      new NextRequest("https://restaurant.example/api/klienti/session"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.user.delivery_address).toBe("15 Rruga e Testit");
    expect(setSessionCookie).toHaveBeenCalledOnce();
  });
});
