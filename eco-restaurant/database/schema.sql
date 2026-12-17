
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
