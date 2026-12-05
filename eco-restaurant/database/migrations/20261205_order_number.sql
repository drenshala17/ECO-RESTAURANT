BEGIN;

LOCK TABLE orders IN ACCESS EXCLUSIVE MODE;

CREATE SEQUENCE IF NOT EXISTS orders_order_number_seq AS BIGINT START WITH 1;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS order_number BIGINT;

WITH unnumbered_orders AS (
  SELECT
    id,
    ROW_NUMBER() OVER (ORDER BY created_at, id)
      + COALESCE((SELECT MAX(order_number) FROM orders), 0) AS order_number
  FROM orders
  WHERE order_number IS NULL
)
UPDATE orders
SET order_number = unnumbered_orders.order_number
FROM unnumbered_orders
WHERE orders.id = unnumbered_orders.id;

ALTER TABLE orders
  ALTER COLUMN order_number
  SET DEFAULT nextval('orders_order_number_seq');

ALTER SEQUENCE orders_order_number_seq
  OWNED BY orders.order_number;

SELECT setval(
  'orders_order_number_seq',
  COALESCE((SELECT MAX(order_number) FROM orders), 0) + 1,
  FALSE
);

ALTER TABLE orders
  ALTER COLUMN order_number SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS orders_order_number_unique_idx
  ON orders (order_number);

COMMIT;
