-- Preparation and review contain private creative material, encrypted with per-record AAD.
CREATE TABLE public.production_preparations (
 id text PRIMARY KEY,
 user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 profile_id text NOT NULL,
 task_id text NOT NULL,
 request_key text NOT NULL,
 input_hash text NOT NULL,
 status text NOT NULL CHECK(status IN ('reference','script','compiling','ready','failed')),
 packet_encrypted text NOT NULL,
 version text,
 error_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(user_id,request_key)
);
ALTER TABLE public.production_jobs ADD COLUMN review_status text NOT NULL DEFAULT 'not_required'
 CHECK(review_status IN ('not_required','pending','running','close','different','uncertain','unavailable'));
ALTER TABLE public.production_jobs ADD COLUMN review_encrypted text;
ALTER TABLE public.production_jobs ADD COLUMN review_started_at timestamptz;
ALTER TABLE public.production_jobs ADD COLUMN review_acknowledged_at timestamptz;
CREATE INDEX production_review_queue ON public.production_jobs(created_at) WHERE status='succeeded' AND review_status='pending';
