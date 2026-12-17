-- Run only by the trusted database operator after independently verifying this account.
-- psql -v user_id='<existing fixed ID>' -v expected_email='<verified email>' -f bootstrap-owner.sql
\set ON_ERROR_STOP on
BEGIN;
SELECT pg_advisory_xact_lock(hashtext('gravity-bootstrap-owner'));
SELECT id FROM public.users WHERE id=:'user_id' FOR UPDATE;
CREATE TEMP TABLE gravity_owner_candidate AS
  SELECT id FROM public.users WHERE id=:'user_id' AND email=lower(trim(:'expected_email')) AND role='user';
DO $$
BEGIN
  IF (SELECT count(*) FROM gravity_owner_candidate) <> 1 THEN
    RAISE EXCEPTION 'Existing account ID and verified email must match an ordinary account';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users WHERE role='owner') THEN
    RAISE EXCEPTION 'An owner already exists; use explicit operator-reviewed role management';
  END IF;
END $$;
UPDATE public.users SET role='owner', can_write=true WHERE id IN (SELECT id FROM gravity_owner_candidate);
DROP TABLE gravity_owner_candidate;
COMMIT;
