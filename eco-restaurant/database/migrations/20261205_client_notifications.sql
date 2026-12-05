BEGIN;

CREATE TABLE IF NOT EXISTS client_notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  push_enabled BOOLEAN NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status order_status NOT NULL,
  message TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT order_notifications_order_status_unique
    UNIQUE (order_id, status)
);

CREATE INDEX IF NOT EXISTS order_notifications_user_created_at_idx
  ON order_notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS order_notifications_user_unread_idx
  ON order_notifications (user_id)
  WHERE read_at IS NULL;

COMMIT;
