import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DELETE,
  GET,
  PATCH,
  POST,
} from "@/app/api/staf/owner/menu/route";
import { executeQuery } from "@/lib/db";
import { getStaffSession } from "@/lib/client-session";
import { enforceRateLimit } from "@/lib/rate-limit";

vi.mock("@/lib/db", () => ({
  executeQuery: vi.fn(),
}));

vi.mock("@/lib/client-session", () => ({
  getStaffSession: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  enforceRateLimit: vi.fn(),
  rateLimitRule: vi.fn((...args: unknown[]) => args),
}));

const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CATEGORY_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DISH_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const ownerDish = {
  id: DISH_ID,
  categoryId: CATEGORY_ID,
  categoryName: "Pijet",
  name: "Limonatë",
  description: "Limonatë e freskët.",
  price: "4.50",
  imageUrl: null,
  isActive: true,
};

function requestWithJson(
  method: "POST" | "PATCH" | "DELETE",
  body: Record<string, unknown>,
): NextRequest {
  return new NextRequest("https://restaurant.example/api/staf/owner/menu", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.mocked(executeQuery).mockReset().mockResolvedValue([]);
  vi.mocked(getStaffSession).mockReset().mockResolvedValue({
    id: OWNER_ID,
    first_name: "Test",
    last_name: "Owner",
    email: "owner@example.invalid",
    role: "owner",
    display_name: "Test Owner",
  });
  vi.mocked(enforceRateLimit).mockReset().mockResolvedValue(null);
});

describe("/api/staf/owner/menu", () => {
  it("returns existing categories and active or inactive dishes to the owner", async () => {
    vi.mocked(executeQuery)
      .mockResolvedValueOnce([{ id: CATEGORY_ID, name: "Pijet" }])
      .mockResolvedValueOnce([ownerDish, { ...ownerDish, id: "inactive", isActive: false }]);

    const request = new NextRequest(
      "https://restaurant.example/api/staf/owner/menu",
    );
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(getStaffSession).toHaveBeenCalledWith(request, ["owner"]);
    expect(body.categories).toEqual([{ id: CATEGORY_ID, name: "Pijet" }]);
    expect(body.dishes).toHaveLength(2);
    expect(vi.mocked(executeQuery).mock.calls[1]?.[0]).not.toContain(
      "WHERE dishes.is_active = TRUE",
    );
  });

  it("creates an active dish with its selected category and no recipe", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([ownerDish]);
    const request = requestWithJson("POST", {
      name: "Limonatë",
      description: "Limonatë e freskët.",
      price: "4.50",
      categoryId: CATEGORY_ID,
      imageUrl: "",
    });

    const response = await POST(request);
    const body = await response.json();
    const [query, parameters] = vi.mocked(executeQuery).mock.calls[0] ?? [];

    expect(response.status).toBe(201);
    expect(body.dish).toEqual(ownerDish);
    expect(query).toContain("INSERT INTO dishes");
    expect(query).toContain("is_active");
    expect(query).not.toContain("dish_recipes");
    expect(query).not.toContain("ingredients");
    expect(parameters).toEqual([
      CATEGORY_ID,
      "Limonatë",
      "Limonatë e freskët.",
      "4.50",
      "",
    ]);
  });

  it("updates only the selected dish price", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      { ...ownerDish, price: "5.00" },
    ]);
    const response = await PATCH(
      requestWithJson("PATCH", { dishId: DISH_ID, price: "5.00" }),
    );
    const body = await response.json();
    const [query, parameters] = vi.mocked(executeQuery).mock.calls[0] ?? [];

    expect(response.status).toBe(200);
    expect(body.dish.price).toBe("5.00");
    expect(query).toContain("SET price = $2::numeric");
    expect(query).not.toContain("is_active =");
    expect(query).not.toContain("dish_recipes");
    expect(parameters).toEqual([DISH_ID, "5.00"]);
  });

  it("deactivates a dish without deleting its order history or recipe links", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([
      { ...ownerDish, isActive: false },
    ]);
    const response = await DELETE(
      requestWithJson("DELETE", { dishId: DISH_ID }),
    );
    const body = await response.json();
    const [query, parameters] = vi.mocked(executeQuery).mock.calls[0] ?? [];

    expect(response.status).toBe(200);
    expect(body.dish).toMatchObject({
      id: DISH_ID,
      price: ownerDish.price,
      isActive: false,
    });
    expect(query).toContain("UPDATE dishes");
    expect(query).toContain("SET is_active = FALSE");
    expect(query).not.toContain("DELETE FROM");
    expect(query).not.toContain("orders");
    expect(query).not.toContain("dish_recipes");
    expect(query).not.toContain("ingredients");
    expect(parameters).toEqual([DISH_ID]);
  });

  it("reactivates a dish without changing price, image, description, recipes, or orders", async () => {
    vi.mocked(executeQuery).mockResolvedValueOnce([ownerDish]);
    const request = requestWithJson("PATCH", {
      dishId: DISH_ID,
      isActive: true,
    });

    const response = await PATCH(request);
    const body = await response.json();
    const [query, parameters] = vi.mocked(executeQuery).mock.calls[0] ?? [];

    expect(response.status).toBe(200);
    expect(getStaffSession).toHaveBeenCalledWith(request, ["owner"]);
    expect(body.dish).toMatchObject({
      price: ownerDish.price,
      imageUrl: ownerDish.imageUrl,
      description: ownerDish.description,
      isActive: true,
    });
    expect(query).toContain("UPDATE dishes");
    expect(query).toContain("SET is_active = TRUE");
    expect(query).not.toContain("SET price =");
    expect(query).not.toContain("orders");
    expect(query).not.toContain("dish_recipes");
    expect(query).not.toContain("ingredients");
    expect(parameters).toEqual([DISH_ID]);
  });

  it("rejects invalid prices and unsafe image URLs before querying the database", async () => {
    const invalidPriceResponse = await PATCH(
      requestWithJson("PATCH", {
        dishId: DISH_ID,
        price: "100000000.00",
      }),
    );
    const unsafeImageResponse = await POST(
      requestWithJson("POST", {
        name: "Limonatë",
        description: "",
        price: "4.50",
        categoryId: CATEGORY_ID,
        imageUrl: "javascript:alert(1)",
      }),
    );

    expect(invalidPriceResponse.status).toBe(400);
    expect(unsafeImageResponse.status).toBe(400);
    expect(executeQuery).not.toHaveBeenCalled();
  });

  it("denies Chef and client sessions before any menu writes", async () => {
    vi.mocked(getStaffSession).mockResolvedValue(null);

    const createResponse = await POST(
      requestWithJson("POST", {
        name: "Limonatë",
        description: "",
        price: "4.50",
        categoryId: CATEGORY_ID,
        imageUrl: "",
      }),
    );
    const updateResponse = await PATCH(
      requestWithJson("PATCH", { dishId: DISH_ID, price: "5.00" }),
    );
    const activateResponse = await PATCH(
      requestWithJson("PATCH", { dishId: DISH_ID, isActive: true }),
    );
    const removeResponse = await DELETE(
      requestWithJson("DELETE", { dishId: DISH_ID }),
    );

    expect(createResponse.status).toBe(401);
    expect(updateResponse.status).toBe(401);
    expect(activateResponse.status).toBe(401);
    expect(removeResponse.status).toBe(401);
    expect(getStaffSession).toHaveBeenCalledTimes(4);
    expect(executeQuery).not.toHaveBeenCalled();
  });
});
