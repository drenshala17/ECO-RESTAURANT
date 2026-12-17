import { NextResponse, type NextRequest } from "next/server";
import { executeQuery } from "@/lib/db";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type MenuCategoryRow = {
  name: string;
};

type MenuDishRow = {
  id: string;
  slug: string | null;
  name: string;
  description: string | null;
  price: string | null;
  image_url: string | null;
  category_name: string;
};

type RestaurantSettingsRow = {
  delivery_enabled: boolean;
};

export async function GET(request: NextRequest) {
  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("menu:ip:sustained", ip, 120, 60),
    rateLimitRule("menu:ip:burst", ip, 30, 15),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    const [categoryRows, dishes, settingsRows] = await Promise.all([
      executeQuery<MenuCategoryRow>(
        "SELECT DISTINCT name FROM food_categories ORDER BY name",
      ),
      executeQuery<MenuDishRow>(
        `SELECT
          dishes.id,
          dishes.slug,
          dishes.name,
          dishes.description,
          dishes.price,
          dishes.image_url,
          food_categories.name AS category_name
        FROM dishes
        INNER JOIN food_categories
          ON dishes.category_id = food_categories.id
        WHERE dishes.is_active = TRUE
        ORDER BY food_categories.name, dishes.name`,
      ),
      executeQuery<RestaurantSettingsRow>(
        "SELECT delivery_enabled FROM restaurant_settings WHERE id = 1",
      ),
    ]);
    const settings = settingsRows[0];

    if (!settings) {
      throw new Error("Konfigurimi global i Delivery nuk u gjet.");
    }

    return NextResponse.json(
      {
        categories: categoryRows.map((category) => category.name),
        dishes,
        deliveryEnabled: settings.delivery_enabled,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Gabim gjatë ngarkimit të menysë nga Neon:", error);
    return NextResponse.json(
      { error: "Menuja nuk mund të ngarkohej." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
