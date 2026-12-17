-- 告警事件 + 订阅表(租户 schema)
-- 配套:docs/22-server-side-cron-and-email-alerts.md §3.3
-- 列名:drizzle tenantSchema.ts 必须与本文件逐列对齐(02-技术方案 §3.9 纪律)

-- 1. 业务事件落点(append-only,writeOnce 模式)
CREATE TABLE IF NOT EXISTS tenant_alert_events (
  id text PRIMARY KEY,
  event_type text NOT NULL,
  severity text NOT NULL,
  payload jsonb NOT NULL,
  dedupe_key text,
  created_at bigint NOT NULL,
  CONSTRAINT tenant_alert_events_severity_chk
    CHECK (severity IN ('low','medium','high','critical'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_tenant_alert_events_dedupe
  ON tenant_alert_events(dedupe_key)
  WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tenant_alert_events_type_created
  ON tenant_alert_events(event_type, created_at DESC);

-- 2. 订阅(per-tenant × per-event × per-recipient,24-A §3 修复:recipient_user_id NOT NULL
--    以让 §1.2 唯一索引生效,PG 把 NULL 当 distinct 多行会破坏订阅去重)
CREATE TABLE IF NOT EXISTS tenant_alert_subscriptions (
  id text PRIMARY KEY,
  event_type text NOT NULL,
  channel text NOT NULL DEFAULT 'email',
  recipient_user_id text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,
  CONSTRAINT tenant_alert_subs_channel_chk
    CHECK (channel IN ('email','webhook','sms'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_tenant_alert_subs_key
  ON tenant_alert_subscriptions(event_type, channel, recipient_user_id);
CREATE INDEX IF NOT EXISTS idx_tenant_alert_subs_enabled
  ON tenant_alert_subscriptions(enabled) WHERE enabled = true;
