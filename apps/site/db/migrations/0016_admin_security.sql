-- 新期限上线后旧会话重新登录，不让七天令牌继承旧权限。
DELETE FROM public.admin_console_sessions;
ALTER TABLE public.admin_console_sessions ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.admin_console_sessions ADD COLUMN device_label text NOT NULL DEFAULT '设备未知';
ALTER TABLE public.admin_console_sessions ADD COLUMN source_label text NOT NULL DEFAULT '来源未知';

CREATE TABLE public.admin_audit_events (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor text NOT NULL,
  action text NOT NULL,
  target text NOT NULL,
  outcome text NOT NULL,
  request_id text NOT NULL,
  before_data jsonb,
  after_data jsonb
);
CREATE INDEX admin_audit_events_time_idx ON public.admin_audit_events(created_at, id);
CREATE INDEX admin_audit_events_request_idx ON public.admin_audit_events(request_id);

-- 白名单快照，绝不序列化 users 密码、会话令牌或邮件正文。
CREATE FUNCTION public.record_admin_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  before_row jsonb; after_row jsonb; before_safe jsonb; after_safe jsonb;
  keys text[]; object_id text;
BEGIN
  before_row := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
  after_row := CASE WHEN TG_OP='DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
  keys := CASE TG_TABLE_NAME
    WHEN 'admin_console_sessions' THEN ARRAY['account','created_at','expires_at','verified_at','device_label','source_label']
    WHEN 'users' THEN ARRAY['plan','role','can_write']
    WHEN 'site_content' THEN ARRAY['announcement','version','download_win_url','download_mac_url']
    WHEN 'plan_overrides' THEN ARRAY['plan_id','field','value']
    WHEN 'desktop_releases' THEN ARRAY['version','platform','arch','status','sha512','released_by']
    WHEN 'desktop_update_policy' THEN ARRAY['minimum_supported_version','enforce','message']
    WHEN 'alert_outbox' THEN ARRAY['status','attempts','sent_at']
  END;
  SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO before_safe FROM jsonb_each(before_row) WHERE key=ANY(keys);
  SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO after_safe FROM jsonb_each(after_row) WHERE key=ANY(keys);
  IF TG_OP='UPDATE' AND before_safe=after_safe THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='site_content' THEN
    before_safe := jsonb_set(jsonb_set(before_safe,'{download_win_url}',to_jsonb(regexp_replace(regexp_replace(coalesce(before_safe->>'download_win_url',''),'[?#].*$',''),'^(https?://)[^/]*@','\1','i'))),'{download_mac_url}',to_jsonb(regexp_replace(regexp_replace(coalesce(before_safe->>'download_mac_url',''),'[?#].*$',''),'^(https?://)[^/]*@','\1','i')));
    after_safe := jsonb_set(jsonb_set(after_safe,'{download_win_url}',to_jsonb(regexp_replace(regexp_replace(coalesce(after_safe->>'download_win_url',''),'[?#].*$',''),'^(https?://)[^/]*@','\1','i'))),'{download_mac_url}',to_jsonb(regexp_replace(regexp_replace(coalesce(after_safe->>'download_mac_url',''),'[?#].*$',''),'^(https?://)[^/]*@','\1','i')));
  END IF;
  -- 用户注册不是权限变更；邮件入队不是管理员重试。
  IF TG_TABLE_NAME IN ('users','alert_outbox') AND TG_OP <> 'UPDATE' THEN RETURN COALESCE(NEW,OLD); END IF;
  object_id := coalesce(after_row->>'id',before_row->>'id','unknown');
  INSERT INTO public.admin_audit_events(actor,action,target,outcome,request_id,before_data,after_data)
  VALUES(coalesce(nullif(current_setting('gravity.audit_actor',true),''),'database:'||current_user),
    coalesce(nullif(current_setting('gravity.audit_action',true),''),TG_TABLE_NAME||'.'||lower(TG_OP)),
    TG_TABLE_NAME||':'||object_id,'changed',
    coalesce(nullif(current_setting('gravity.audit_request',true),''),'tx:'||txid_current()::text),before_safe,after_safe);
  RETURN COALESCE(NEW,OLD);
END $$;
CREATE TRIGGER admin_audit_users AFTER UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.record_admin_change();
CREATE TRIGGER admin_audit_content AFTER INSERT OR UPDATE OR DELETE ON public.site_content FOR EACH ROW EXECUTE FUNCTION public.record_admin_change();
CREATE TRIGGER admin_audit_plans AFTER INSERT OR UPDATE OR DELETE ON public.plan_overrides FOR EACH ROW EXECUTE FUNCTION public.record_admin_change();
CREATE TRIGGER admin_audit_releases AFTER INSERT OR UPDATE OR DELETE ON public.desktop_releases FOR EACH ROW EXECUTE FUNCTION public.record_admin_change();
CREATE TRIGGER admin_audit_policy AFTER INSERT OR UPDATE OR DELETE ON public.desktop_update_policy FOR EACH ROW EXECUTE FUNCTION public.record_admin_change();
CREATE TRIGGER admin_audit_outbox AFTER UPDATE ON public.alert_outbox FOR EACH ROW EXECUTE FUNCTION public.record_admin_change();

CREATE TRIGGER admin_audit_sessions AFTER INSERT OR UPDATE OR DELETE ON public.admin_console_sessions FOR EACH ROW EXECUTE FUNCTION public.record_admin_change();
