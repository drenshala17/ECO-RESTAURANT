import { NextResponse } from "next/server";
import { executeQuery } from "@/lib/db";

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

export async function GET() {
  try {
    const [categoryRows, dishes] = await Promise.all([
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
        ORDER BY food_categories.name, dishes.name`,
      ),
    ]);

    return NextResponse.json(
      {
        categories: categoryRows.map((category) => category.name),
        dishes,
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
