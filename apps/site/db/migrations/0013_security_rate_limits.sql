-- Sensitive routes share atomic rate limits across Node workers/instances.
CREATE TABLE IF NOT EXISTS public.security_rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS security_rate_limits_expiry_idx ON public.security_rate_limits(expires_at);
