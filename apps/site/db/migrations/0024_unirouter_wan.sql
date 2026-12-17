ALTER TABLE public.ai_service_configs DROP CONSTRAINT ai_service_configs_id_check;
ALTER TABLE public.ai_service_configs ADD CONSTRAINT ai_service_configs_id_check CHECK (id IN ('deepseek','qwen','minimax','unirouter'));
