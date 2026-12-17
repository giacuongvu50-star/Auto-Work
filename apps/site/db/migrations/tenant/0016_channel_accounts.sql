-- 渠道账号 + app 凭证 + token 刷新日志(租户 schema,沿 02-技术方案 §3.9 §3.12)
-- 配套:docs/27-channel-expansion.md §13.1
-- 列名:drizzle tenantSchema.ts 必须与本文件逐列对齐

-- 1. channel_accounts(主表,per-tenant × per-profile × per-channel)
CREATE TABLE IF NOT EXISTS channel_accounts (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  profile_id text NOT NULL,
  channel text NOT NULL,
  platform_user_id text NOT NULL,
  display_name text NOT NULL,
  profile_url text,
  avatar_url text,
  access_token_encrypted text,
  refresh_token_encrypted text,
  token_expires_at bigint,
  scope text,
  app_credentials_id text,
  status text NOT NULL DEFAULT 'active',
  last_sync_at bigint,
  last_health_check_at bigint,
  consecutive_failures integer NOT NULL DEFAULT 0,
  auto_disabled boolean NOT NULL DEFAULT false,
  follower_count bigint,
  following_count bigint,
  content_count bigint,
  total_engagement bigint,
  last_stats_sync_at bigint,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,
  CONSTRAINT channel_accounts_status_chk
    CHECK (status IN ('active','token_expired','revoked','quota_exceeded','disabled')),
  CONSTRAINT channel_accounts_channel_chk
    -- PR-D1 实施反馈:用 core 现有 6 值 + 1 新(weibo),不用 27-D spec 的 wechat_mp/wechat_channel
    -- (gongzhonghao ≡ wechat_mp,shipinhao ≡ wechat_channel,见 core/types.ts:10)
    CHECK (channel IN ('xiaohongshu','zhihu','bilibili','gongzhonghao','weibo','shipinhao','douyin'))
);
CREATE INDEX IF NOT EXISTS idx_channel_accounts_profile ON channel_accounts(profile_id);
CREATE INDEX IF NOT EXISTS idx_channel_accounts_channel ON channel_accounts(channel);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_channel_accounts_platform_user
  ON channel_accounts(channel, platform_user_id, profile_id);
CREATE INDEX IF NOT EXISTS idx_channel_accounts_status
  ON channel_accounts(status, token_expires_at)
  WHERE auto_disabled = false;

-- 2. app_credentials(每渠道账号绑一对 app_id / app_secret,沿 §6.2)
CREATE TABLE IF NOT EXISTS app_credentials (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  channel text NOT NULL,
  app_id text NOT NULL,
  app_secret_encrypted text NOT NULL,
  purpose text NOT NULL,
  label text,
  created_at bigint NOT NULL,
  CONSTRAINT app_credentials_channel_chk
    CHECK (channel IN ('xiaohongshu','zhihu','bilibili','gongzhonghao','weibo','shipinhao','douyin'))
);
CREATE INDEX IF NOT EXISTS idx_app_credentials_tenant ON app_credentials(tenant_id, channel);

-- 3. channel_token_refresh_log(append-only 审计)
CREATE TABLE IF NOT EXISTS channel_token_refresh_log (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  tenant_id text NOT NULL,
  refreshed_at bigint NOT NULL,
  outcome text NOT NULL,
  error_code text,
  error_message text,
  CONSTRAINT channel_token_refresh_log_outcome_chk
    CHECK (outcome IN ('success','failed'))
);
CREATE INDEX IF NOT EXISTS idx_token_refresh_account ON channel_token_refresh_log(account_id, refreshed_at DESC);

-- 4. 扩已有表:metric_entries + publish_jobs 加 channel_account_id(nullable,旧数据 null)
ALTER TABLE metric_entries ADD COLUMN IF NOT EXISTS channel_account_id text;
ALTER TABLE publish_jobs ADD COLUMN IF NOT EXISTS channel_account_id text;
ALTER TABLE publish_jobs ADD COLUMN IF NOT EXISTS platform_content_id text;

CREATE INDEX IF NOT EXISTS idx_metric_entries_channel ON metric_entries(channel_account_id);
CREATE INDEX IF NOT EXISTS idx_publish_jobs_channel ON publish_jobs(channel_account_id);
