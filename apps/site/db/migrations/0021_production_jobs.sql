-- Workflow payloads are encrypted; console queries must select operational columns only.
CREATE TABLE public.production_jobs (
 id text PRIMARY KEY,
 user_id text REFERENCES public.users(id) ON DELETE CASCADE,
 profile_id text,
 task_id text,
 kind text NOT NULL CHECK(kind IN ('diagnostic','image','trial','final')),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','submitting','running','collecting','succeeded','failed','uncertain')),
 request_key text NOT NULL,
 payload_encrypted text NOT NULL,
 payload_hash text NOT NULL,
 parent_id text REFERENCES public.production_jobs(id),
 round_id text NOT NULL,
 approved_at timestamptz,
 delivered_at timestamptz,
 prompt_id text NOT NULL UNIQUE,
 workflow_version text NOT NULL,
 result jsonb,
 error_code text,
 lease_owner text,
 lease_until timestamptz,
 next_check_at timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX production_jobs_request_idx ON public.production_jobs(user_id,request_key) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX production_jobs_final_idx ON public.production_jobs(parent_id) WHERE kind='final';
CREATE INDEX production_jobs_queue_idx ON public.production_jobs(next_check_at) WHERE status IN ('queued','submitting','running','collecting');
CREATE TABLE public.production_operations (
 job_id text NOT NULL REFERENCES public.production_jobs(id) ON DELETE CASCADE,
 operation text NOT NULL,
 status text NOT NULL CHECK(status IN ('started','completed','rejected')),
 response_encrypted text,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(job_id,operation)
);
CREATE TABLE public.production_workers (
 id text PRIMARY KEY,
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL
);
