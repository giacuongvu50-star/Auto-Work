CREATE TABLE public.ai_service_configs (
 id text PRIMARY KEY CHECK (id IN ('deepseek','qwen','minimax')),
 enabled boolean NOT NULL DEFAULT false,
 base_url text NOT NULL,
 key_encrypted text NOT NULL,
 revision integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now()
);
-- Audit only non-secret metadata. Neither plaintext nor ciphertext enters history.
CREATE FUNCTION public.record_ai_service_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 INSERT INTO public.admin_audit_events(actor,action,target,outcome,request_id,before_data,after_data)
 VALUES(coalesce(nullif(current_setting('gravity.audit_actor',true),''),'database:'||current_user),
 'ai.service', 'ai_service_configs:'||NEW.id,'changed',
 coalesce(nullif(current_setting('gravity.audit_request',true),''),'tx:'||txid_current()::text),
 CASE WHEN TG_OP='UPDATE' THEN jsonb_build_object('enabled',OLD.enabled,'base_url',OLD.base_url,'revision',OLD.revision) ELSE '{}'::jsonb END,
 jsonb_build_object('enabled',NEW.enabled,'base_url',NEW.base_url,'revision',NEW.revision));
 RETURN NEW;
END $$;
CREATE TRIGGER admin_audit_ai_services AFTER INSERT OR UPDATE ON public.ai_service_configs FOR EACH ROW EXECUTE FUNCTION public.record_ai_service_change();
CREATE TABLE public.ai_media_requests (
 id text PRIMARY KEY,
 user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 kind text NOT NULL,
 api_path text NOT NULL,
 base_url text NOT NULL,
 status text NOT NULL DEFAULT 'reserved',
 task_id text,
 file_id text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_media_requests_quota_idx ON public.ai_media_requests(user_id,kind,created_at);
CREATE UNIQUE INDEX ai_media_requests_task_idx ON public.ai_media_requests(task_id) WHERE task_id IS NOT NULL;
CREATE INDEX ai_media_requests_file_idx ON public.ai_media_requests(user_id,file_id);
