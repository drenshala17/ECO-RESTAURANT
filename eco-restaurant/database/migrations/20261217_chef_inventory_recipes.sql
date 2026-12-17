BEGIN;

CREATE TABLE IF NOT EXISTS ingredients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(200) NOT NULL UNIQUE,
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'g', 'L', 'ml', 'piece')),
  stock_quantity NUMERIC(18, 6) NOT NULL DEFAULT 0
    CHECK (stock_quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE ingredients
  ALTER COLUMN stock_quantity TYPE NUMERIC(18, 6)
  USING stock_quantity::NUMERIC(18, 6);

CREATE TABLE IF NOT EXISTS dish_recipes (
  dish_id UUID NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  ingredient_id UUID NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  quantity_per_dish NUMERIC(14, 3) NOT NULL
    CHECK (quantity_per_dish > 0),
  quantity_unit TEXT NOT NULL
    CONSTRAINT dish_recipes_quantity_unit_check
    CHECK (quantity_unit IN ('kg', 'g', 'L', 'ml', 'piece')),
  PRIMARY KEY (dish_id, ingredient_id)
);

ALTER TABLE dish_recipes
  ADD COLUMN IF NOT EXISTS quantity_unit TEXT;

UPDATE dish_recipes
SET quantity_unit = ingredients.unit
FROM ingredients
WHERE ingredients.id = dish_recipes.ingredient_id
  AND dish_recipes.quantity_unit IS NULL;

ALTER TABLE dish_recipes
  ALTER COLUMN quantity_unit SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'dish_recipes_quantity_unit_check'
      AND conrelid = 'dish_recipes'::regclass
  ) THEN
    ALTER TABLE dish_recipes
      ADD CONSTRAINT dish_recipes_quantity_unit_check
      CHECK (quantity_unit IN ('kg', 'g', 'L', 'ml', 'piece'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS dish_recipes_ingredient_id_idx
  ON dish_recipes (ingredient_id);

CREATE OR REPLACE FUNCTION accept_chef_order_with_inventory(p_order_id UUID)
RETURNS TABLE (
  outcome TEXT,
  updated_order_id UUID,
  updated_client_id UUID,
  updated_order_number TEXT,
  updated_status order_status,
  issue_ingredient_name TEXT,
  issue_ingredient_unit TEXT,
  required_quantity NUMERIC,
  available_quantity NUMERIC
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_order RECORD;
  v_requirement RECORD;
  v_issue_ingredient_name TEXT;
  v_issue_ingredient_unit TEXT;
BEGIN
  SELECT orders.id,
         orders.client_id,
         orders.order_number::TEXT AS order_number,
         orders.status
  INTO v_order
  FROM orders
  WHERE orders.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY
      SELECT 'not_found'::TEXT, NULL::UUID, NULL::UUID, NULL::TEXT,
             NULL::order_status, NULL::TEXT, NULL::TEXT, NULL::NUMERIC,
             NULL::NUMERIC;
    RETURN;
  END IF;

  IF v_order.status <> 'pending'::order_status THEN
    RETURN QUERY
      SELECT 'conflict'::TEXT, v_order.id, v_order.client_id,
             v_order.order_number, v_order.status, NULL::TEXT, NULL::TEXT,
             NULL::NUMERIC, NULL::NUMERIC;
    RETURN;
  END IF;

  PERFORM 1
  FROM dish_recipes
  INNER JOIN order_items
    ON order_items.dish_id = dish_recipes.dish_id
  WHERE order_items.order_id = p_order_id
  ORDER BY dish_recipes.ingredient_id, dish_recipes.dish_id
  FOR SHARE OF dish_recipes;

  IF NOT EXISTS (
    SELECT 1
    FROM order_items
    WHERE order_items.order_id = p_order_id
  ) OR EXISTS (
    SELECT 1
    FROM order_items
    WHERE order_items.order_id = p_order_id
      AND (
        order_items.dish_id IS NULL
        OR NOT EXISTS (
          SELECT 1
          FROM dish_recipes
          WHERE dish_recipes.dish_id = order_items.dish_id
        )
      )
  ) THEN
    RETURN QUERY
      SELECT 'recipe_missing'::TEXT, v_order.id, v_order.client_id,
             v_order.order_number, v_order.status, NULL::TEXT, NULL::TEXT,
             NULL::NUMERIC, NULL::NUMERIC;
    RETURN;
  END IF;

  SELECT ingredients.name, ingredients.unit
  INTO v_issue_ingredient_name, v_issue_ingredient_unit
  FROM order_items
  INNER JOIN dish_recipes
    ON dish_recipes.dish_id = order_items.dish_id
  INNER JOIN ingredients
    ON ingredients.id = dish_recipes.ingredient_id
  WHERE order_items.order_id = p_order_id
    AND NOT (
      ingredients.unit = dish_recipes.quantity_unit
      OR (
        ingredients.unit IN ('kg', 'g')
        AND dish_recipes.quantity_unit IN ('kg', 'g')
      )
      OR (
        ingredients.unit IN ('L', 'ml')
        AND dish_recipes.quantity_unit IN ('L', 'ml')
      )
      OR (
        ingredients.unit = 'piece'
        AND dish_recipes.quantity_unit = 'piece'
      )
    )
  ORDER BY ingredients.id, dish_recipes.dish_id
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY
      SELECT 'unit_mismatch'::TEXT, v_order.id, v_order.client_id,
             v_order.order_number, v_order.status,
             v_issue_ingredient_name, v_issue_ingredient_unit,
             NULL::NUMERIC, NULL::NUMERIC;
    RETURN;
  END IF;

  FOR v_requirement IN
    SELECT ingredients.id AS ingredient_id,
           ingredients.name AS ingredient_name,
           ingredients.unit AS ingredient_unit,
           ingredients.stock_quantity AS available_quantity,
           requirements.required_quantity
    FROM ingredients
    INNER JOIN (
      SELECT dish_recipes.ingredient_id,
             SUM(
               CASE
                 WHEN ingredients.unit = dish_recipes.quantity_unit
                   THEN dish_recipes.quantity_per_dish
                 WHEN ingredients.unit = 'kg'
                   AND dish_recipes.quantity_unit = 'g'
                   THEN dish_recipes.quantity_per_dish / 1000
                 WHEN ingredients.unit = 'g'
                   AND dish_recipes.quantity_unit = 'kg'
                   THEN dish_recipes.quantity_per_dish * 1000
                 WHEN ingredients.unit = 'L'
                   AND dish_recipes.quantity_unit = 'ml'
                   THEN dish_recipes.quantity_per_dish / 1000
                 WHEN ingredients.unit = 'ml'
                   AND dish_recipes.quantity_unit = 'L'
                   THEN dish_recipes.quantity_per_dish * 1000
               END * order_items.quantity
             ) AS required_quantity
      FROM order_items
      INNER JOIN dish_recipes
        ON dish_recipes.dish_id = order_items.dish_id
      INNER JOIN ingredients
        ON ingredients.id = dish_recipes.ingredient_id
      WHERE order_items.order_id = p_order_id
      GROUP BY dish_recipes.ingredient_id
    ) AS requirements
      ON requirements.ingredient_id = ingredients.id
    ORDER BY ingredients.id
    FOR UPDATE OF ingredients
  LOOP
    IF v_requirement.available_quantity < v_requirement.required_quantity THEN
      RETURN QUERY
        SELECT 'insufficient_stock'::TEXT, v_order.id, v_order.client_id,
               v_order.order_number, v_order.status,
               v_requirement.ingredient_name, v_requirement.ingredient_unit,
               v_requirement.required_quantity,
               v_requirement.available_quantity;
      RETURN;
    END IF;
  END LOOP;

  WITH requirements AS (
    SELECT dish_recipes.ingredient_id,
           SUM(
             CASE
               WHEN ingredients.unit = dish_recipes.quantity_unit
                 THEN dish_recipes.quantity_per_dish
               WHEN ingredients.unit = 'kg'
                 AND dish_recipes.quantity_unit = 'g'
                 THEN dish_recipes.quantity_per_dish / 1000
               WHEN ingredients.unit = 'g'
                 AND dish_recipes.quantity_unit = 'kg'
                 THEN dish_recipes.quantity_per_dish * 1000
               WHEN ingredients.unit = 'L'
                 AND dish_recipes.quantity_unit = 'ml'
                 THEN dish_recipes.quantity_per_dish / 1000
               WHEN ingredients.unit = 'ml'
                 AND dish_recipes.quantity_unit = 'L'
                 THEN dish_recipes.quantity_per_dish * 1000
             END * order_items.quantity
           ) AS required_quantity
    FROM order_items
    INNER JOIN dish_recipes
      ON dish_recipes.dish_id = order_items.dish_id
    INNER JOIN ingredients
      ON ingredients.id = dish_recipes.ingredient_id
    WHERE order_items.order_id = p_order_id
    GROUP BY dish_recipes.ingredient_id
  )
  UPDATE ingredients
  SET stock_quantity = ingredients.stock_quantity - requirements.required_quantity,
      updated_at = clock_timestamp()
  FROM requirements
  WHERE ingredients.id = requirements.ingredient_id;

  UPDATE orders
  SET status = 'confirmed'::order_status,
      updated_at = clock_timestamp()
  WHERE orders.id = p_order_id
    AND orders.status = 'pending'::order_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending order changed while inventory was being deducted.';
  END IF;

  RETURN QUERY
    SELECT 'accepted'::TEXT, v_order.id, v_order.client_id,
           v_order.order_number, 'confirmed'::order_status, NULL::TEXT,
           NULL::TEXT, NULL::NUMERIC, NULL::NUMERIC;
END;
$$;

REVOKE ALL ON FUNCTION accept_chef_order_with_inventory(UUID) FROM PUBLIC;

-- Grant EXECUTE only after verifying the application runtime database role.

COMMIT;
