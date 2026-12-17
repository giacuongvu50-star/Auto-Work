-- Retain only the opaque identifiers needed to remove files after account/job deletion.
CREATE TABLE public.production_cleanup (
 job_id text PRIMARY KEY,
 prompt_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.enqueue_production_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO public.production_cleanup(job_id,prompt_id) VALUES(OLD.id,OLD.prompt_id) ON CONFLICT(job_id) DO NOTHING;
 RETURN OLD;
END;
$$;
CREATE TRIGGER production_cleanup_deleted AFTER DELETE ON public.production_jobs FOR EACH ROW EXECUTE FUNCTION public.enqueue_production_cleanup();
