-- One active reset per user; raw bearer tokens are never stored.
CREATE TABLE password_resets (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
