-- 提供方调用记录与用户成功额度分离；旧启动次数不能推算成成功次数。
CREATE TABLE public.video_usage_units (
 user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 unit_key text NOT NULL,
 phase text NOT NULL CHECK (phase IN ('trial','final','standalone')),
 completed_at timestamptz,
 reserved_until timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id,unit_key)
);
CREATE INDEX video_usage_units_daily_idx ON public.video_usage_units(user_id,completed_at);
ALTER TABLE public.ai_media_requests ADD COLUMN video_unit_key text;
ALTER TABLE public.ai_media_requests ADD COLUMN request_key text;
CREATE UNIQUE INDEX ai_media_requests_request_idx ON public.ai_media_requests(user_id,request_key) WHERE request_key IS NOT NULL;
