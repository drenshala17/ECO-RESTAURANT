BEGIN;

ALTER TABLE users
  ALTER COLUMN password_hash DROP NOT NULL;

CREATE TABLE oauth_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL
    CONSTRAINT oauth_accounts_provider_check
    CHECK (provider IN ('google', 'apple')),
  provider_subject TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT oauth_accounts_provider_subject_unique
    UNIQUE (provider, provider_subject),
  CONSTRAINT oauth_accounts_user_provider_unique
    UNIQUE (user_id, provider)
);

COMMIT;
