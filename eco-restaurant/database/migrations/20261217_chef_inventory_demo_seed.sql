BEGIN;

LOCK TABLE dishes IN SHARE MODE;

CREATE TEMP TABLE demo_dishes (
  id UUID PRIMARY KEY,
  slug VARCHAR(100) NOT NULL,
  name VARCHAR(200) NOT NULL
) ON COMMIT DROP;

INSERT INTO demo_dishes (id, slug, name)
VALUES
  (
    '228343f0-6ccc-4ffe-bd8a-6e05496ed1e2',
    'burrata-domate-te-pjekura',
    'Burrata me domate të pjekura'
  ),
  (
    'f841328f-fcf1-4043-930c-aa5600eb4522',
    'fileto-vici-me-trumze',
    'Fileto viçi me trumzë'
  ),
  (
    '9ac600e4-8d96-475e-9e38-b59283a42c92',
    'karkaleca-me-agrumet',
    'Karkaleca me agrume'
  ),
  (
    '6b8fa2d0-4fc4-4efd-a167-159658f567f7',
    'risotto-kerpudha-pylli',
    'Risotto me kërpudha pylli'
  ),
  (
    'f4d127b0-50c8-4aa8-a997-9629e9c90317',
    'salmon-me-barishte',
    'Salmon me barishte'
  ),
  (
    '0b32a18b-ce52-4255-b750-058e68aa4d9c',
    'tiramisu-klasik',
    'Tiramisu klasik'
  );

DO $$
BEGIN
  IF (SELECT COUNT(*) FROM dishes) <> 6
     OR EXISTS (
       SELECT 1
       FROM demo_dishes AS expected
       LEFT JOIN dishes AS actual
         ON actual.id = expected.id
       WHERE actual.id IS NULL
          OR actual.slug IS DISTINCT FROM expected.slug
          OR actual.name IS DISTINCT FROM expected.name
     )
  THEN
    RAISE EXCEPTION
      'Expected exactly the six verified menu dishes; no inventory seed was applied.';
  END IF;
END $$;

CREATE TEMP TABLE demo_ingredients (
  name VARCHAR(200) PRIMARY KEY,
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'g', 'L', 'ml', 'piece')),
  initial_stock NUMERIC(18, 6) NOT NULL CHECK (initial_stock >= 0)
) ON COMMIT DROP;

INSERT INTO demo_ingredients (name, unit, initial_stock)
VALUES
  ('Burrata', 'piece', 100),
  ('Domate', 'kg', 20),
  ('Vaj ulliri', 'L', 10),
  ('Borzilok', 'g', 2000),
  ('Fileto viçi', 'kg', 25),
  ('Trumzë', 'g', 1000),
  ('Salcë vere e kuqe', 'L', 8),
  ('Gjalpë', 'kg', 5),
  ('Karkaleca', 'kg', 15),
  ('Agrume', 'kg', 10),
  ('Kopër', 'g', 1500),
  ('Oriz Carnaroli', 'kg', 20),
  ('Kërpudha pylli', 'kg', 10),
  ('Parmixhano', 'kg', 8),
  ('Lëng perimesh', 'L', 20),
  ('Salmon', 'kg', 20),
  ('Barishte të freskëta', 'g', 1500),
  ('Bizele', 'kg', 10),
  ('Lëng limoni', 'L', 8),
  ('Mascarpone', 'kg', 15),
  ('Biskota savoiardi', 'piece', 500),
  ('Kafe espresso', 'L', 8),
  ('Kakao', 'g', 2000),
  ('Vezë', 'piece', 300),
  ('Sheqer', 'kg', 8);

INSERT INTO ingredients (name, unit, stock_quantity)
SELECT name, unit, initial_stock
FROM demo_ingredients
ORDER BY name
ON CONFLICT (name) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM demo_ingredients AS expected
    LEFT JOIN ingredients AS actual
      ON actual.name = expected.name
    WHERE actual.id IS NULL
       OR actual.unit IS DISTINCT FROM expected.unit
  ) THEN
    RAISE EXCEPTION
      'An existing ingredient has a different unit; no recipe seed was applied.';
  END IF;
END $$;

CREATE TEMP TABLE demo_recipes (
  dish_id UUID NOT NULL REFERENCES demo_dishes(id),
  ingredient_name VARCHAR(200) NOT NULL REFERENCES demo_ingredients(name),
  quantity_per_dish NUMERIC(14, 3) NOT NULL CHECK (quantity_per_dish > 0),
  quantity_unit TEXT NOT NULL CHECK (
    quantity_unit IN ('kg', 'g', 'L', 'ml', 'piece')
  ),
  PRIMARY KEY (dish_id, ingredient_name)
) ON COMMIT DROP;

INSERT INTO demo_recipes (
  dish_id,
  ingredient_name,
  quantity_per_dish,
  quantity_unit
)
VALUES
  ('228343f0-6ccc-4ffe-bd8a-6e05496ed1e2', 'Burrata', 1, 'piece'),
  ('228343f0-6ccc-4ffe-bd8a-6e05496ed1e2', 'Domate', 150, 'g'),
  ('228343f0-6ccc-4ffe-bd8a-6e05496ed1e2', 'Vaj ulliri', 15, 'ml'),
  ('228343f0-6ccc-4ffe-bd8a-6e05496ed1e2', 'Borzilok', 5, 'g'),

  ('f841328f-fcf1-4043-930c-aa5600eb4522', 'Fileto viçi', 220, 'g'),
  ('f841328f-fcf1-4043-930c-aa5600eb4522', 'Trumzë', 2, 'g'),
  ('f841328f-fcf1-4043-930c-aa5600eb4522', 'Salcë vere e kuqe', 60, 'ml'),
  ('f841328f-fcf1-4043-930c-aa5600eb4522', 'Gjalpë', 15, 'g'),

  ('9ac600e4-8d96-475e-9e38-b59283a42c92', 'Karkaleca', 180, 'g'),
  ('9ac600e4-8d96-475e-9e38-b59283a42c92', 'Agrume', 50, 'g'),
  ('9ac600e4-8d96-475e-9e38-b59283a42c92', 'Kopër', 30, 'g'),
  ('9ac600e4-8d96-475e-9e38-b59283a42c92', 'Vaj ulliri', 10, 'ml'),

  ('6b8fa2d0-4fc4-4efd-a167-159658f567f7', 'Oriz Carnaroli', 90, 'g'),
  ('6b8fa2d0-4fc4-4efd-a167-159658f567f7', 'Kërpudha pylli', 120, 'g'),
  ('6b8fa2d0-4fc4-4efd-a167-159658f567f7', 'Parmixhano', 25, 'g'),
  ('6b8fa2d0-4fc4-4efd-a167-159658f567f7', 'Lëng perimesh', 250, 'ml'),

  ('f4d127b0-50c8-4aa8-a997-9629e9c90317', 'Salmon', 180, 'g'),
  ('f4d127b0-50c8-4aa8-a997-9629e9c90317', 'Barishte të freskëta', 5, 'g'),
  ('f4d127b0-50c8-4aa8-a997-9629e9c90317', 'Bizele', 100, 'g'),
  ('f4d127b0-50c8-4aa8-a997-9629e9c90317', 'Lëng limoni', 20, 'ml'),

  ('0b32a18b-ce52-4255-b750-058e68aa4d9c', 'Mascarpone', 100, 'g'),
  ('0b32a18b-ce52-4255-b750-058e68aa4d9c', 'Biskota savoiardi', 3, 'piece'),
  ('0b32a18b-ce52-4255-b750-058e68aa4d9c', 'Kafe espresso', 30, 'ml'),
  ('0b32a18b-ce52-4255-b750-058e68aa4d9c', 'Kakao', 5, 'g'),
  ('0b32a18b-ce52-4255-b750-058e68aa4d9c', 'Vezë', 1, 'piece'),
  ('0b32a18b-ce52-4255-b750-058e68aa4d9c', 'Sheqer', 15, 'g');

INSERT INTO dish_recipes (
  dish_id,
  ingredient_id,
  quantity_per_dish,
  quantity_unit
)
SELECT
  recipe.dish_id,
  ingredient.id,
  recipe.quantity_per_dish,
  recipe.quantity_unit
FROM demo_recipes AS recipe
INNER JOIN ingredients AS ingredient
  ON ingredient.name = recipe.ingredient_name
ORDER BY recipe.dish_id, ingredient.id
ON CONFLICT (dish_id, ingredient_id) DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM demo_recipes AS expected
    INNER JOIN ingredients AS ingredient
      ON ingredient.name = expected.ingredient_name
    LEFT JOIN dish_recipes AS actual
      ON actual.dish_id = expected.dish_id
     AND actual.ingredient_id = ingredient.id
    WHERE actual.dish_id IS NULL
       OR actual.quantity_per_dish IS DISTINCT FROM expected.quantity_per_dish
       OR actual.quantity_unit IS DISTINCT FROM expected.quantity_unit
  ) THEN
    RAISE EXCEPTION
      'A seeded recipe conflicts with an existing recipe; review it before retrying.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM demo_dishes AS dish
    LEFT JOIN dish_recipes AS recipe
      ON recipe.dish_id = dish.id
    LEFT JOIN ingredients AS ingredient
      ON ingredient.id = recipe.ingredient_id
    GROUP BY dish.id
    HAVING COUNT(recipe.ingredient_id) = 0
       OR BOOL_OR(
         NOT (
           ingredient.unit = recipe.quantity_unit
           OR (
             ingredient.unit IN ('kg', 'g')
             AND recipe.quantity_unit IN ('kg', 'g')
           )
           OR (
             ingredient.unit IN ('L', 'ml')
             AND recipe.quantity_unit IN ('L', 'ml')
           )
           OR (
             ingredient.unit = 'piece'
             AND recipe.quantity_unit = 'piece'
           )
         )
       )
  ) THEN
    RAISE EXCEPTION
      'Every menu dish must have recipes with units compatible with inventory.';
  END IF;
END $$;

COMMIT;

SELECT COUNT(*) AS ingredient_count
FROM ingredients;

SELECT
  COUNT(*) AS recipe_count,
  COUNT(DISTINCT dish_id) AS dishes_with_recipes
FROM dish_recipes;

SELECT
  dishes.name,
  dishes.slug,
  COUNT(dish_recipes.ingredient_id) AS recipe_ingredient_count,
  COALESCE(
    STRING_AGG(
      FORMAT(
        '%s: %s %s',
        ingredients.name,
        dish_recipes.quantity_per_dish,
        dish_recipes.quantity_unit
      ),
      ', '
      ORDER BY ingredients.name
    ),
    ''
  ) AS recipe,
  COALESCE(
    BOOL_AND(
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
    ),
    FALSE
  ) AS units_compatible
FROM dishes
LEFT JOIN dish_recipes
  ON dish_recipes.dish_id = dishes.id
LEFT JOIN ingredients
  ON ingredients.id = dish_recipes.ingredient_id
WHERE dishes.id IN (
  '228343f0-6ccc-4ffe-bd8a-6e05496ed1e2',
  'f841328f-fcf1-4043-930c-aa5600eb4522',
  '9ac600e4-8d96-475e-9e38-b59283a42c92',
  '6b8fa2d0-4fc4-4efd-a167-159658f567f7',
  'f4d127b0-50c8-4aa8-a997-9629e9c90317',
  '0b32a18b-ce52-4255-b750-058e68aa4d9c'
)
GROUP BY dishes.id, dishes.name, dishes.slug
ORDER BY dishes.slug;
