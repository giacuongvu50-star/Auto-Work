-- 发信在事务外执行；领取令牌用于防止旧 worker 覆盖新领取结果。
ALTER TABLE alert_outbox ADD COLUMN IF NOT EXISTS claim_token text;
ALTER TABLE alert_outbox ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz;
ALTER TABLE alert_outbox ADD COLUMN IF NOT EXISTS first_attempt_at timestamptz;
