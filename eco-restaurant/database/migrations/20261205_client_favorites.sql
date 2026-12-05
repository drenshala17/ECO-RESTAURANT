BEGIN;

CREATE TABLE IF NOT EXISTS client_favorite_dishes (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id UUID NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, dish_id)
);

CREATE INDEX IF NOT EXISTS client_favorite_dishes_dish_id_idx
  ON client_favorite_dishes (dish_id);

COMMIT;
