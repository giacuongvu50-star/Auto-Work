-- 商业化:租户级配额状态 + 用量镜像
-- 配套:docs/24-cloud-llm-proxy-and-billing.md
-- 时间戳:租户 schema 沿用 bigint epoch ms(见 0001_domain_tables + tenantSchema.ts 现有表)
-- 列名:drizzle tenantSchema.ts 必须与本文件逐列对齐(02-技术方案 §3.9 纪律)

-- 1. tenant_quotas(实时配额状态,per-tenant × per-quota-kind × per-period)
CREATE TABLE IF NOT EXISTS tenant_quotas (
  id text PRIMARY KEY,
  quota_kind text NOT NULL,
  period_start bigint NOT NULL,
  period_end bigint NOT NULL,
  used_value bigint NOT NULL DEFAULT 0,
  limit_value bigint NOT NULL,
  reset_at bigint NOT NULL,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL,
  CONSTRAINT tenant_quotas_kind_chk
    CHECK (quota_kind IN ('llm_flash','llm_pro','image_gen','video_gen','platform_publish'))
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_quotas_kind_period_idx
  ON tenant_quotas(quota_kind, period_start);

-- 2. usage_records_mirror(供用户自查,轻量元数据)
-- 注:不存 token 明细,只存总量;明细走 public.usage_records
CREATE TABLE IF NOT EXISTS usage_records_mirror (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  profile_id text,
  model text NOT NULL,
  kind text NOT NULL,
  total_tokens integer NOT NULL,
  occurred_at bigint NOT NULL,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_records_mirror_occurred_idx
  ON usage_records_mirror(occurred_at DESC);
CREATE INDEX IF NOT EXISTS usage_records_mirror_user_idx
  ON usage_records_mirror(user_id, occurred_at DESC);
