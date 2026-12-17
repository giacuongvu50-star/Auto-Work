-- 行业模板库(public schema)
-- 配套:docs/25-multi-profile-build-and-templates.md §7.2/§7.3
-- 时间戳:public schema 沿用 timestamptz DEFAULT now()(见 0001/0002/0003 + schema.ts)
-- 实施反馈:spec 原稿写 bigint,与现有 public 模式不符,按现有模式改 timestamptz

-- 1. industry_templates(主表)
CREATE TABLE IF NOT EXISTS industry_templates (
  id text PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  display_name text NOT NULL,
  description text NOT NULL,
  line text NOT NULL,
  schema_version integer NOT NULL,
  payload jsonb NOT NULL,
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT industry_templates_line_chk
    CHECK (line IN ('product','personal','both'))
);
CREATE INDEX IF NOT EXISTS industry_templates_line_idx
  ON industry_templates(line) WHERE disabled_at IS NULL;

-- 2. templates_seed_log(seed 启动 hook 留痕)
CREATE TABLE IF NOT EXISTS templates_seed_log (
  id text PRIMARY KEY,
  triggered_by text NOT NULL,
  slug text NOT NULL,
  action text NOT NULL,
  from_version integer,
  to_version integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT templates_seed_log_action_chk
    CHECK (action IN ('inserted','updated','skipped_disabled','migrated'))
);
CREATE INDEX IF NOT EXISTS idx_templates_seed_log_created
  ON templates_seed_log(created_at DESC);
