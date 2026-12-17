-- 告警 outbox 队列(public schema,跨租户)
-- 配套:docs/22-server-side-cron-and-email-alerts.md §3.3
-- 列名:drizzle schema.ts 必须与本文件逐列对齐(02-技术方案 §3.9 纪律)

CREATE TABLE IF NOT EXISTS alert_outbox (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  event_id text,
  event_type text NOT NULL,
  channel text NOT NULL DEFAULT 'email',
  recipient_email text NOT NULL,
  template_key text NOT NULL,
  template_vars jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT alert_outbox_status_chk
    CHECK (status IN ('pending','sent','failed_permanent')),
  CONSTRAINT alert_outbox_channel_chk
    CHECK (channel IN ('email','webhook','sms'))
);
CREATE INDEX IF NOT EXISTS idx_alert_outbox_pending
  ON alert_outbox(status, next_attempt_at)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_alert_outbox_tenant
  ON alert_outbox(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alert_outbox_dedupe
  ON alert_outbox(tenant_id, template_key, (template_vars->>'dedupeKey'))
  WHERE status IN ('pending','sent');
