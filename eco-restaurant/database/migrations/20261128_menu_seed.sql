BEGIN;

LOCK TABLE food_categories, dishes IN SHARE ROW EXCLUSIVE MODE;

ALTER TABLE dishes
  ADD COLUMN IF NOT EXISTS price DECIMAL(10, 2) CHECK (price >= 0),
  ADD COLUMN IF NOT EXISTS image_url TEXT,
  ADD COLUMN IF NOT EXISTS slug VARCHAR(100);

CREATE UNIQUE INDEX IF NOT EXISTS dishes_slug_unique_idx
  ON dishes (slug);

CREATE TEMP TABLE menu_seed (
  slug VARCHAR(100) PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  category_name VARCHAR(100) NOT NULL,
  price DECIMAL(10, 2) NOT NULL,
  image_url TEXT NOT NULL
) ON COMMIT DROP;

INSERT INTO menu_seed (slug, name, description, category_name, price, image_url)
VALUES
  (
    'burrata-domate-te-pjekura',
    'Burrata me domate të pjekura',
    'Burrata kremoze, domate të ëmbla dhe vaj borziloku.',
    'Antipasta',
    12.50,
    'https://images.unsplash.com/photo-1608897013039-887f21d8c804?auto=format&fit=crop&w=900&q=85'
  ),
  (
    'karkaleca-me-agrumet',
    'Karkaleca me agrume',
    'Karkaleca të freskët, agrume dhe sallatë me kopër.',
    'Antipasta',
    16.00,
    'https://images.unsplash.com/photo-1559339352-11d035aa65de?auto=format&fit=crop&w=900&q=85'
  ),
  (
    'fileto-vici-me-trumze',
    'Fileto viçi me trumzë',
    'Fileto e pjekur në perfeksion me salcë vere të kuqe.',
    'Pjata kryesore',
    28.00,
    'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=900&q=85'
  ),
  (
    'risotto-kerpudha-pylli',
    'Risotto me kërpudha pylli',
    'Oriz Carnaroli, kërpudha pylli dhe parmixhano i vjetëruar.',
    'Pjata kryesore',
    19.50,
    'https://images.unsplash.com/photo-1476124369491-e7addf5db371?auto=format&fit=crop&w=900&q=85'
  ),
  (
    'salmon-me-barishte',
    'Salmon me barishte',
    'Salmon i egër, pure bizeleje dhe salcë me limon.',
    'Pjata kryesore',
    24.00,
    'https://images.unsplash.com/photo-1467003909585-2f8a72700288?auto=format&fit=crop&w=900&q=85'
  ),
  (
    'tiramisu-klasik',
    'Tiramisu klasik',
    'Krem mascarpone, kafe espresso dhe kakao e hidhur.',
    'Ëmbëlsira',
    8.00,
    'https://images.unsplash.com/photo-1571877227200-a0d98ea607e9?auto=format&fit=crop&w=900&q=85'
  );

DO $$
DECLARE
  menu_slug VARCHAR(100);
  menu_name VARCHAR(200);
  menu_category_name VARCHAR(100);
  menu_price DECIMAL(10, 2);
  existing_dish_id UUID;
  existing_dish_name VARCHAR;
  existing_dish_slug VARCHAR(100);
  existing_dish_price DECIMAL(10, 2);
  existing_category_name VARCHAR(100);
  matching_dishes INTEGER;
BEGIN
  IF EXISTS (
    SELECT category.name
    FROM food_categories AS category
    JOIN (SELECT DISTINCT category_name FROM menu_seed) AS expected
      ON category.name = expected.category_name
    GROUP BY category.name
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'A menu category has multiple existing rows; reconcile them before seeding.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM food_categories AS category
    JOIN (SELECT DISTINCT category_name FROM menu_seed) AS expected
      ON LOWER(BTRIM(category.name)) = LOWER(expected.category_name)
    WHERE category.name <> expected.category_name
  ) THEN
    RAISE EXCEPTION
      'A menu category exists with different casing or whitespace; reconcile it before seeding.';
  END IF;

  INSERT INTO food_categories (name)
  SELECT DISTINCT menu.category_name
  FROM menu_seed AS menu
  WHERE NOT EXISTS (
    SELECT 1
    FROM food_categories AS existing
    WHERE existing.name = menu.category_name
  );

  FOR menu_slug IN SELECT slug FROM menu_seed ORDER BY slug LOOP
    SELECT name, category_name, price
    INTO menu_name, menu_category_name, menu_price
    FROM menu_seed
    WHERE slug = menu_slug;

    IF NOT FOUND THEN
      RAISE EXCEPTION
        'Menu seed row "%" disappeared during seeding.',
        menu_slug;
    END IF;

    SELECT COUNT(*)
    INTO matching_dishes
    FROM dishes AS dish
    WHERE LOWER(BTRIM(dish.name)) = LOWER(menu_name)
       OR dish.slug = menu_slug;

    IF matching_dishes > 1 THEN
      RAISE EXCEPTION
        'Multiple existing dishes match menu slug "%"; reconcile them before seeding.',
        menu_slug;
    ELSIF matching_dishes = 1 THEN
      SELECT
        dish.id,
        dish.name,
        dish.slug,
        dish.price,
        category.name
      INTO
        existing_dish_id,
        existing_dish_name,
        existing_dish_slug,
        existing_dish_price,
        existing_category_name
      FROM dishes AS dish
      JOIN food_categories AS category ON category.id = dish.category_id
      WHERE LOWER(BTRIM(dish.name)) = LOWER(menu_name)
         OR dish.slug = menu_slug;

      IF NOT FOUND THEN
        RAISE EXCEPTION
          'Existing dish for menu slug "%" has no matching category; reconcile it before seeding.',
          menu_slug;
      END IF;

      IF existing_dish_name IS DISTINCT FROM menu_name
         OR existing_category_name IS DISTINCT FROM menu_category_name
         OR (
           existing_dish_price IS NOT NULL
           AND existing_dish_price IS DISTINCT FROM menu_price
         ) THEN
        RAISE EXCEPTION
          'Existing dish conflicts with menu slug "%"; no dish data was changed.',
          menu_slug;
      END IF;

      IF existing_dish_slug IS NOT NULL AND existing_dish_slug <> menu_slug THEN
        RAISE EXCEPTION
          'Existing dish "%" already has a different slug; no dish data was changed.',
          menu_name;
      ELSIF existing_dish_slug IS NULL THEN
        UPDATE dishes
        SET slug = menu_slug
        WHERE id = existing_dish_id;
      END IF;
    END IF;
  END LOOP;
END $$;

INSERT INTO dishes (slug, category_id, name, description, price, image_url)
SELECT
  menu.slug,
  category.id,
  menu.name,
  menu.description,
  menu.price,
  menu.image_url
FROM menu_seed AS menu
JOIN food_categories AS category ON category.name = menu.category_name
WHERE NOT EXISTS (
  SELECT 1
  FROM dishes AS existing
  WHERE existing.slug = menu.slug
)
ON CONFLICT (slug) DO NOTHING;

COMMIT;
