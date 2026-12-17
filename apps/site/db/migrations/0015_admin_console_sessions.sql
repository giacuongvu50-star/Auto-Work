CREATE TABLE IF NOT EXISTS public.admin_console_sessions (
  id text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  account text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_console_sessions_expiry_idx ON public.admin_console_sessions(expires_at);
