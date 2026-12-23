import { NextResponse, type NextRequest } from "next/server";
import { executeQuery } from "@/lib/db";
import {
  findAndRenewStaffSession,
  getStaffSessionToken,
  type StaffSessionUser,
} from "@/lib/client-session";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type InventoryUnit = "kg" | "g" | "L" | "ml" | "piece";

type IngredientRow = {
  id: string;
  name: string;
  quantity: string;
  unit: InventoryUnit;
  recipes_json: string;
};

type RecipeRow = {
  dishName: string;
  quantityPerDish: string;
  quantityUnit: InventoryUnit;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUANTITY_PATTERN = /^(?:0|[1-9]\d{0,10})(?:\.\d{1,6})?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function authorizeInventoryStaff(
  request: NextRequest,
): Promise<
  | { staff: StaffSessionUser; response: null }
  | { staff: null; response: NextResponse }
> {
  const token = getStaffSessionToken(request);
  if (!token) {
    return {
      staff: null,
      response: jsonResponse(
        { success: false, error: "Duhet të kyçeni si pronar ose kuzhinier." },
        401,
      ),
    };
  }

  let staff: StaffSessionUser | null;
  try {
    staff = await findAndRenewStaffSession(token);
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit të stafit:", error);
    return {
      staff: null,
      response: jsonResponse(
        { success: false, error: "Sesioni nuk mund të verifikohej." },
        500,
      ),
    };
  }

  if (!staff) {
    return {
      staff: null,
      response: jsonResponse(
        { success: false, error: "Sesioni është i pavlefshëm ose ka skaduar." },
        401,
      ),
    };
  }

  if (staff.role !== "chef" && staff.role !== "owner") {
    return {
      staff: null,
      response: jsonResponse(
        { success: false, error: "Vetëm pronarët dhe kuzhinierët mund të menaxhojnë inventarin." },
        403,
      ),
    };
  }

  return { staff, response: null };
}

function parseRecipes(recipesJson: string): RecipeRow[] {
  const recipes: unknown = JSON.parse(recipesJson);
  if (!Array.isArray(recipes)) {
    throw new Error("Recetat e inventarit nuk janë listë.");
  }

  return recipes.map((recipe) => {
    if (
      !isRecord(recipe) ||
      typeof recipe.dishName !== "string" ||
      typeof recipe.quantityPerDish !== "string" ||
      (recipe.quantityUnit !== "kg" &&
        recipe.quantityUnit !== "g" &&
        recipe.quantityUnit !== "L" &&
        recipe.quantityUnit !== "ml" &&
        recipe.quantityUnit !== "piece")
    ) {
      throw new Error("Të dhënat e recetës janë të pavlefshme.");
    }

    return {
      dishName: recipe.dishName,
      quantityPerDish: recipe.quantityPerDish,
      quantityUnit: recipe.quantityUnit,
    };
  });
}

export async function GET(request: NextRequest) {
  const authorization = await authorizeInventoryStaff(request);
  if (authorization.response) {
    return authorization.response;
  }

  try {
    const ingredients = await executeQuery<IngredientRow>(
      `SELECT
         ingredients.id::text AS id,
         ingredients.name,
         ingredients.stock_quantity::text AS quantity,
         ingredients.unit,
         COALESCE(
           json_agg(
             json_build_object(
               'dishName', dishes.name,
               'quantityPerDish', dish_recipes.quantity_per_dish::text,
               'quantityUnit', dish_recipes.quantity_unit
             )
             ORDER BY dishes.name
           ) FILTER (WHERE dishes.id IS NOT NULL),
           '[]'::json
         )::text AS recipes_json
       FROM ingredients
       LEFT JOIN dish_recipes
         ON dish_recipes.ingredient_id = ingredients.id
       LEFT JOIN dishes
         ON dishes.id = dish_recipes.dish_id
       GROUP BY ingredients.id
       ORDER BY ingredients.name`,
    );

    return jsonResponse(
      {
        success: true,
        ingredients: ingredients.map((ingredient) => ({
          id: ingredient.id,
          name: ingredient.name,
          quantity: ingredient.quantity,
          unit: ingredient.unit,
          recipes: parseRecipes(ingredient.recipes_json),
        })),
      },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë leximit të inventarit:", error);
    return jsonResponse(
      { success: false, error: "Inventari nuk mund të ngarkohej." },
      500,
    );
  }
}

export async function PATCH(request: NextRequest) {
  const authorization = await authorizeInventoryStaff(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("chef-inventory:staff:minute", authorization.staff.id, 30, 60),
    rateLimitRule("chef-inventory:staff:10min", authorization.staff.id, 120, 600),
    rateLimitRule("chef-inventory:ip:minute", ip, 120, 60),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(
      { success: false, error: "Kërkesa duhet të përmbajë JSON të vlefshëm." },
      400,
    );
  }

  if (
    !isRecord(body) ||
    Object.keys(body).length !== 2 ||
    typeof body.ingredientId !== "string" ||
    !UUID_PATTERN.test(body.ingredientId) ||
    typeof body.quantity !== "string" ||
    !QUANTITY_PATTERN.test(body.quantity)
  ) {
    return jsonResponse(
      {
        success: false,
        error: "Dërgoni UUID-në e përbërësit dhe një sasi jo-negative me deri në 6 shifra dhjetore.",
      },
      400,
    );
  }

  try {
    const updatedIngredients = await executeQuery<{
      id: string;
      name: string;
      quantity: string;
      unit: InventoryUnit;
    }>(
      `UPDATE ingredients
       SET stock_quantity = $2::numeric,
           updated_at = clock_timestamp()
       WHERE id = $1::uuid
         AND (
           unit <> 'piece'
           OR $2::numeric = TRUNC($2::numeric)
         )
       RETURNING id::text AS id,
                 name,
                 stock_quantity::text AS quantity,
                 unit`,
      [body.ingredientId, body.quantity],
    );
    const ingredient = updatedIngredients[0];

    if (!ingredient) {
      const existingIngredients = await executeQuery<{ unit: InventoryUnit }>(
        `SELECT unit
         FROM ingredients
         WHERE id = $1::uuid`,
        [body.ingredientId],
      );

      if (existingIngredients[0]?.unit === "piece") {
        return jsonResponse(
          {
            success: false,
            error: "Sasia e përbërësit duhet të jetë numër i plotë.",
          },
          400,
        );
      }

      return jsonResponse(
        { success: false, error: "Përbërësi nuk u gjet." },
        404,
      );
    }

    return jsonResponse({ success: true, ingredient }, 200);
  } catch (error) {
    console.error("Gabim gjatë përditësimit të sasisë së inventarit:", error);
    return jsonResponse(
      { success: false, error: "Sasia e inventarit nuk mund të ruhej." },
      500,
    );
  }
}
