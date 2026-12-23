
CREATE TYPE user_role AS ENUM ('client', 'chef', 'owner');

CREATE TYPE order_status AS ENUM (
  'pending',
  'confirmed',
  'preparing',
  'ready',
  'completed',
  'cancelled'
);

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL,
  password_hash TEXT NOT NULL,
  role user_role NOT NULL DEFAULT 'client',
  delivery_address VARCHAR(500),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE staff_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name VARCHAR(200) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE food_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE dishes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES food_categories(id) ON DELETE RESTRICT,
  name VARCHAR NOT NULL,
  description TEXT,
  price DECIMAL(10, 2) CHECK (price >= 0),
  image_url TEXT,
  slug VARCHAR(100),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE client_favorite_dishes (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id UUID NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, dish_id)
);

CREATE SEQUENCE orders_order_number_seq AS BIGINT START WITH 1;

CREATE TABLE orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number BIGINT NOT NULL DEFAULT nextval('orders_order_number_seq'),
  client_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  fulfillment_type TEXT NOT NULL DEFAULT 'standard'
    CHECK (fulfillment_type IN ('standard', 'delivery')),
  delivery_address VARCHAR(500),
  status order_status NOT NULL DEFAULT 'pending',
  total_amount DECIMAL(10, 2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  idempotency_key UUID,
  idempotency_request_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT orders_idempotency_fields_check CHECK (
    (idempotency_key IS NULL AND idempotency_request_hash IS NULL)
    OR (idempotency_key IS NOT NULL AND idempotency_request_hash IS NOT NULL)
  ),
  CONSTRAINT orders_idempotency_request_hash_check CHECK (
    idempotency_request_hash IS NULL
    OR idempotency_request_hash ~ '^[0-9a-f]{64}$'
  )
);

ALTER SEQUENCE orders_order_number_seq OWNED BY orders.order_number;

CREATE TABLE restaurant_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  delivery_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO restaurant_settings (id, delivery_enabled)
VALUES (1, FALSE);

CREATE TABLE order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id UUID REFERENCES dishes(id) ON DELETE SET NULL,
  dish_name VARCHAR(200) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price DECIMAL(10, 2) NOT NULL CHECK (unit_price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE ingredients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(200) NOT NULL UNIQUE,
  unit TEXT NOT NULL CHECK (unit IN ('kg', 'g', 'L', 'ml', 'piece')),
  stock_quantity NUMERIC(18, 6) NOT NULL DEFAULT 0
    CHECK (stock_quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE dish_recipes (
  dish_id UUID NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  ingredient_id UUID NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  quantity_per_dish NUMERIC(14, 3) NOT NULL
    CHECK (quantity_per_dish > 0),
  quantity_unit TEXT NOT NULL
    CONSTRAINT dish_recipes_quantity_unit_check
    CHECK (quantity_unit IN ('kg', 'g', 'L', 'ml', 'piece')),
  PRIMARY KEY (dish_id, ingredient_id)
);

CREATE TABLE client_notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  push_enabled BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE order_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status order_status NOT NULL,
  message TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, status)
);

CREATE UNIQUE INDEX users_email_lower_unique_idx
  ON users (LOWER(email));

CREATE INDEX sessions_user_id_idx
  ON sessions (user_id);

CREATE INDEX sessions_expires_at_idx
  ON sessions (expires_at);

CREATE INDEX dishes_category_id_idx
  ON dishes (category_id);

CREATE UNIQUE INDEX dishes_slug_unique_idx
  ON dishes (slug);

CREATE INDEX client_favorite_dishes_dish_id_idx
  ON client_favorite_dishes (dish_id);

CREATE INDEX orders_client_id_idx
  ON orders (client_id);

CREATE UNIQUE INDEX orders_order_number_unique_idx
  ON orders (order_number);

CREATE INDEX orders_status_idx
  ON orders (status);

CREATE INDEX orders_created_at_idx
  ON orders (created_at);

CREATE UNIQUE INDEX orders_client_idempotency_key_unique_idx
  ON orders (client_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX order_items_order_id_idx
  ON order_items (order_id);

CREATE INDEX order_items_dish_id_idx
  ON order_items (dish_id);

CREATE INDEX dish_recipes_ingredient_id_idx
  ON dish_recipes (ingredient_id);

CREATE INDEX order_notifications_user_created_at_idx
  ON order_notifications (user_id, created_at DESC);

CREATE INDEX order_notifications_user_unread_idx
  ON order_notifications (user_id)
  WHERE read_at IS NULL;

CREATE TABLE api_rate_limit_buckets (
  bucket_hash CHAR(64) PRIMARY KEY
    CHECK (bucket_hash ~ '^[0-9a-f]{64}$'),
  tokens NUMERIC(18, 6) NOT NULL CHECK (tokens >= 0),
  last_refill_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX api_rate_limit_buckets_expires_at_idx
  ON api_rate_limit_buckets (expires_at);

CREATE OR REPLACE FUNCTION try_consume_api_rate_limits(p_buckets JSONB)
RETURNS TABLE (allowed BOOLEAN, retry_after_seconds INTEGER)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_bucket RECORD;
  v_tokens NUMERIC;
  v_last_refill_at TIMESTAMPTZ;
  v_expires_at TIMESTAMPTZ;
  v_refilled_tokens NUMERIC;
  v_row_exists BOOLEAN;
  v_retry_after NUMERIC := 0;
BEGIN
  IF p_buckets IS NULL THEN
    RAISE EXCEPTION 'Rate limit buckets must be a non-empty JSON array.';
  END IF;

  IF jsonb_typeof(p_buckets) <> 'array' THEN
    RAISE EXCEPTION 'Rate limit buckets must be a non-empty JSON array.';
  END IF;

  IF jsonb_array_length(p_buckets) = 0 THEN
    RAISE EXCEPTION 'Rate limit buckets must be a non-empty JSON array.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_buckets) AS input(
      bucket_hash TEXT,
      capacity NUMERIC,
      refill_per_second NUMERIC,
      cost NUMERIC
    )
    WHERE bucket_hash IS NULL
       OR bucket_hash !~ '^[0-9a-f]{64}$'
       OR capacity IS NULL
       OR capacity <= 0
       OR capacity > 1000000
       OR refill_per_second IS NULL
       OR refill_per_second <= 0
       OR refill_per_second > 1000000
       OR cost IS NULL
       OR cost <= 0
       OR cost > capacity
  ) THEN
    RAISE EXCEPTION 'A rate limit bucket specification is invalid.';
  END IF;

  IF EXISTS (
    SELECT bucket_hash
    FROM jsonb_to_recordset(p_buckets) AS input(
      bucket_hash TEXT,
      capacity NUMERIC,
      refill_per_second NUMERIC,
      cost NUMERIC
    )
    GROUP BY bucket_hash
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Rate limit bucket hashes must be unique.';
  END IF;

  FOR v_bucket IN
    SELECT bucket_hash
    FROM jsonb_to_recordset(p_buckets) AS input(
      bucket_hash TEXT,
      capacity NUMERIC,
      refill_per_second NUMERIC,
      cost NUMERIC
    )
    ORDER BY bucket_hash
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(v_bucket.bucket_hash, 0));
  END LOOP;

  FOR v_bucket IN
    SELECT bucket_hash, capacity, refill_per_second, cost
    FROM jsonb_to_recordset(p_buckets) AS input(
      bucket_hash TEXT,
      capacity NUMERIC,
      refill_per_second NUMERIC,
      cost NUMERIC
    )
    ORDER BY bucket_hash
  LOOP
    SELECT tokens, last_refill_at, expires_at
    INTO v_tokens, v_last_refill_at, v_expires_at
    FROM api_rate_limit_buckets
    WHERE bucket_hash = v_bucket.bucket_hash
    FOR UPDATE;

    v_row_exists := FOUND;

    IF NOT v_row_exists OR v_expires_at <= v_now THEN
      v_refilled_tokens := v_bucket.capacity;
    ELSE
      v_refilled_tokens := LEAST(
        v_bucket.capacity,
        v_tokens + GREATEST(
          0,
          EXTRACT(EPOCH FROM (v_now - v_last_refill_at))::NUMERIC
            * v_bucket.refill_per_second
        )
      );
    END IF;

    IF v_refilled_tokens < v_bucket.cost THEN
      v_retry_after := GREATEST(
        v_retry_after,
        (v_bucket.cost - v_refilled_tokens) / v_bucket.refill_per_second
      );
    END IF;
  END LOOP;

  IF v_retry_after > 0 THEN
    RETURN QUERY
      SELECT FALSE, GREATEST(1, CEIL(v_retry_after)::INTEGER);
    RETURN;
  END IF;

  FOR v_bucket IN
    SELECT bucket_hash, capacity, refill_per_second, cost
    FROM jsonb_to_recordset(p_buckets) AS input(
      bucket_hash TEXT,
      capacity NUMERIC,
      refill_per_second NUMERIC,
      cost NUMERIC
    )
    ORDER BY bucket_hash
  LOOP
    SELECT tokens, last_refill_at, expires_at
    INTO v_tokens, v_last_refill_at, v_expires_at
    FROM api_rate_limit_buckets
    WHERE bucket_hash = v_bucket.bucket_hash
    FOR UPDATE;

    v_row_exists := FOUND;

    IF NOT v_row_exists OR v_expires_at <= v_now THEN
      v_refilled_tokens := v_bucket.capacity;
    ELSE
      v_refilled_tokens := LEAST(
        v_bucket.capacity,
        v_tokens + GREATEST(
          0,
          EXTRACT(EPOCH FROM (v_now - v_last_refill_at))::NUMERIC
            * v_bucket.refill_per_second
        )
      );
    END IF;

    INSERT INTO api_rate_limit_buckets (
      bucket_hash,
      tokens,
      last_refill_at,
      expires_at
    )
    VALUES (
      v_bucket.bucket_hash,
      v_refilled_tokens - v_bucket.cost,
      v_now,
      v_now + INTERVAL '48 hours'
    )
    ON CONFLICT (bucket_hash)
    DO UPDATE SET
      tokens = EXCLUDED.tokens,
      last_refill_at = EXCLUDED.last_refill_at,
      expires_at = EXCLUDED.expires_at;
  END LOOP;

  RETURN QUERY SELECT TRUE, 0;
END;
$$;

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
