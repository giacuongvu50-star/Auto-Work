-- Proofs never contain the raw proof or TOTP secret. Logout/reset cascades proofs.
CREATE TABLE IF NOT EXISTS public.admin_api_proofs (
  proof_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  session_token_hash text NOT NULL REFERENCES public.sessions(token_hash) ON DELETE CASCADE,
  factor_fingerprint text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_api_proofs_expiry_idx ON public.admin_api_proofs(expires_at);
