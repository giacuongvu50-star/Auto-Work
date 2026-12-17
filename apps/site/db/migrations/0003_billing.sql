-- 商业化:账号 + 计费 + 配额 + 用量计量 + 告警
-- 配套:docs/24-cloud-llm-proxy-and-billing.md
-- 时间戳:public schema 沿用 timestamptz DEFAULT now() (见 0001/0002 + schema.ts:13/21/30)
-- 列名:drizzle schema.ts 必须与本文件逐列对齐(02-技术方案 §3.9 纪律)

-- 1. 扩 users 表
ALTER TABLE users
  ADD COLUMN plan text NOT NULL DEFAULT 'free',
  ADD COLUMN plan_renews_at timestamptz,
  ADD COLUMN billing_email text,
  ADD COLUMN subscription_status text NOT NULL DEFAULT 'inactive',
  ADD COLUMN stripe_customer_id text;
CREATE INDEX IF NOT EXISTS users_plan_idx ON users(plan);

-- 2. plans 表(档位元数据,seed 进 3 行:Free / Pro / Business)
CREATE TABLE IF NOT EXISTS plans (
  id text PRIMARY KEY,
  display_name text NOT NULL,
  price_cents integer NOT NULL,
  currency text NOT NULL DEFAULT 'CNY',
  monthly_quota jsonb NOT NULL,
  overage_policy text NOT NULL DEFAULT 'hard_limit',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plans_overage_policy_chk
    CHECK (overage_policy IN ('hard_limit','soft_limit','queue'))
);

-- 3. subscriptions
CREATE TABLE IF NOT EXISTS subscriptions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id text NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending',
  started_at timestamptz NOT NULL DEFAULT now(),
  current_period_start timestamptz NOT NULL DEFAULT now(),
  current_period_end timestamptz NOT NULL,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subscriptions_status_chk
    CHECK (status IN ('pending','active','past_due','canceled','expired'))
);
CREATE INDEX IF NOT EXISTS subscriptions_user_idx ON subscriptions(user_id, status);
CREATE INDEX IF NOT EXISTS subscriptions_period_end_idx ON subscriptions(current_period_end)
  WHERE status IN ('active','past_due');

-- 4. payment_intents
CREATE TABLE IF NOT EXISTS payment_intents (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  plan_id text NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  amount_cents integer NOT NULL,
  currency text NOT NULL DEFAULT 'CNY',
  provider text NOT NULL,
  provider_intent_id text,
  status text NOT NULL DEFAULT 'pending',
  failure_reason text,
  succeeded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_intents_status_chk
    CHECK (status IN ('pending','succeeded','failed','refunded'))
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_intents_provider_idx
  ON payment_intents(provider, provider_intent_id)
  WHERE provider_intent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_intents_user_status_idx
  ON payment_intents(user_id, status, created_at DESC);

-- 5. invoices
CREATE TABLE IF NOT EXISTS invoices (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  subscription_id text REFERENCES subscriptions(id) ON DELETE SET NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  subtotal_cents integer NOT NULL DEFAULT 0,
  overage_cents integer NOT NULL DEFAULT 0,
  total_cents integer NOT NULL,
  currency text NOT NULL DEFAULT 'CNY',
  status text NOT NULL DEFAULT 'draft',
  issued_at timestamptz,
  paid_at timestamptz,
  invoice_pdf_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoices_status_chk
    CHECK (status IN ('draft','issued','paid','void'))
);
CREATE INDEX IF NOT EXISTS invoices_user_period_idx
  ON invoices(user_id, period_start DESC);
CREATE INDEX IF NOT EXISTS invoices_status_idx ON invoices(status, period_end);

-- 6. usage_records(权威)
CREATE TABLE IF NOT EXISTS usage_records (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id text NOT NULL,
  profile_id text,
  model text NOT NULL,
  kind text NOT NULL,
  prompt_tokens integer NOT NULL,
  completion_tokens integer NOT NULL,
  total_tokens integer NOT NULL,
  request_id text,
  request_dedupe_key text,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT usage_records_kind_chk
    CHECK (kind IN ('llm_flash','llm_pro'))
);
CREATE INDEX IF NOT EXISTS usage_records_user_occurred_idx
  ON usage_records(user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS usage_records_tenant_occurred_idx
  ON usage_records(tenant_id, occurred_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS usage_records_dedupe_idx
  ON usage_records(request_dedupe_key)
  WHERE request_dedupe_key IS NOT NULL;
