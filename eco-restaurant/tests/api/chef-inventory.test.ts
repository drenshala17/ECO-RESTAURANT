import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PATCH } from "@/app/api/staf/inventory/route";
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

const INGREDIENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STAFF_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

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

describe("/api/staf/inventory", () => {
  it("returns current stock and recipe links", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        id: INGREDIENT_ID,
        name: "Flour",
        quantity: "3.500",
        unit: "kg",
        recipes_json: JSON.stringify([
          {
            dishName: "Bread",
            quantityPerDish: "200.000000",
            quantityUnit: "g",
          },
        ]),
      },
    ]);

    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/inventory"),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.ingredients[0]).toEqual({
      id: INGREDIENT_ID,
      name: "Flour",
      quantity: "3.500",
      unit: "kg",
      recipes: [{
        dishName: "Bread",
        quantityPerDish: "200.000000",
        quantityUnit: "g",
      }],
    });
  });

  it("rejects malformed or negative stock quantities before writing", async () => {
    const response = await PATCH(
      new NextRequest("https://restaurant.example/api/staf/inventory", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ingredientId: INGREDIENT_ID,
          quantity: "-1",
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("updates stock with a parameterized query", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        id: INGREDIENT_ID,
        name: "Flour",
        quantity: "4.250",
        unit: "kg",
      },
    ]);

    const response = await PATCH(
      new NextRequest("https://restaurant.example/api/staf/inventory", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ingredientId: INGREDIENT_ID,
          quantity: "4.250",
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(executeQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE ingredients"),
      [INGREDIENT_ID, "4.250"],
    );
    expect(enforceRateLimit).toHaveBeenCalledOnce();
  });

  it("accepts six-decimal stock quantities for converted units", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      {
        id: INGREDIENT_ID,
        name: "Flour",
        quantity: "4.250001",
        unit: "kg",
      },
    ]);

    const response = await PATCH(
      new NextRequest("https://restaurant.example/api/staf/inventory", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ingredientId: INGREDIENT_ID,
          quantity: "4.250001",
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(executeQuery).toHaveBeenCalledWith(
      expect.stringContaining("UPDATE ingredients"),
      [INGREDIENT_ID, "4.250001"],
    );
  });

  it("denies inventory reads to non-chef staff", async () => {
    vi.mocked(findAndRenewStaffSession).mockResolvedValueOnce({
      id: STAFF_ID,
      first_name: "Test",
      last_name: "Owner",
      email: "owner@example.invalid",
      role: "owner",
      display_name: "Test Owner",
    });

    const response = await GET(
      new NextRequest("https://restaurant.example/api/staf/inventory"),
    );

    expect(response.status).toBe(403);
    expect(executeQuery).not.toHaveBeenCalled();
  });
});
