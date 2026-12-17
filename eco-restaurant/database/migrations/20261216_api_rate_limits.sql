BEGIN;

CREATE TABLE IF NOT EXISTS api_rate_limit_buckets (
  bucket_hash CHAR(64) PRIMARY KEY
    CHECK (bucket_hash ~ '^[0-9a-f]{64}$'),
  tokens NUMERIC(18, 6) NOT NULL CHECK (tokens >= 0),
  last_refill_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS api_rate_limit_buckets_expires_at_idx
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

COMMIT;
