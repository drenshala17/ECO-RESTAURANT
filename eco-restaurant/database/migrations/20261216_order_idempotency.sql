BEGIN;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS idempotency_key UUID,
  ADD COLUMN IF NOT EXISTS idempotency_request_hash TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_idempotency_fields_check'
      AND conrelid = 'orders'::regclass
  ) THEN
    ALTER TABLE orders
      ADD CONSTRAINT orders_idempotency_fields_check
      CHECK (
        (idempotency_key IS NULL AND idempotency_request_hash IS NULL)
        OR (idempotency_key IS NOT NULL AND idempotency_request_hash IS NOT NULL)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_idempotency_request_hash_check'
      AND conrelid = 'orders'::regclass
  ) THEN
    ALTER TABLE orders
      ADD CONSTRAINT orders_idempotency_request_hash_check
      CHECK (
        idempotency_request_hash IS NULL
        OR idempotency_request_hash ~ '^[0-9a-f]{64}$'
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS orders_client_idempotency_key_unique_idx
  ON orders (client_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

COMMIT;
