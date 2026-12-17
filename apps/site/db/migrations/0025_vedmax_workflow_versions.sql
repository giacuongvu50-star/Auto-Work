CREATE TABLE public.vedmax_workflow_versions (
  revision integer PRIMARY KEY CHECK (revision > 0),
  definition jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now()
);
