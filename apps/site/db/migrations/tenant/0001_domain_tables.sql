-- 租户领域表(在 tenant_<id> schema 内执行,列名与 core/src/db/schema.ts 对齐)。
-- 全部 IF NOT EXISTS:迁移可在并发热路径上幂等重放(审查 #29)。
-- 时间统一存 epoch 毫秒(bigint),与客户端域类型一致;嵌套结构进 jsonb。
CREATE TABLE IF NOT EXISTS profiles (
  id text PRIMARY KEY,
  kind text NOT NULL,
  data jsonb NOT NULL,
  created_at bigint NOT NULL,
  updated_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS diagnoses (
  id text PRIMARY KEY,
  profile_id text NOT NULL,
  line text NOT NULL,
  readiness text NOT NULL,
  summary text NOT NULL,
  issues jsonb NOT NULL,
  track_recommendations jsonb,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_diagnoses_profile ON diagnoses(profile_id);

CREATE TABLE IF NOT EXISTS strategies (
  id text PRIMARY KEY,
  profile_id text NOT NULL,
  kind text NOT NULL,
  channel_priority jsonb NOT NULL,
  goals_30d jsonb NOT NULL,
  cadence jsonb NOT NULL,
  data jsonb NOT NULL,
  confirmed_at bigint,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_strategies_profile ON strategies(profile_id);

CREATE TABLE IF NOT EXISTS plans (
  id text PRIMARY KEY,
  strategy_id text NOT NULL,
  start_date text NOT NULL,
  days integer NOT NULL,
  rationale text,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_plans_strategy ON plans(strategy_id);

CREATE TABLE IF NOT EXISTS plan_tasks (
  id text PRIMARY KEY,
  plan_id text NOT NULL,
  date text NOT NULL,
  channel text NOT NULL,
  format text NOT NULL,
  topic text NOT NULL,
  angle text,
  goal text NOT NULL,
  status text NOT NULL DEFAULT 'todo',
  content_id text
);
CREATE INDEX IF NOT EXISTS idx_plan_tasks_plan_date ON plan_tasks(plan_id, date);

CREATE TABLE IF NOT EXISTS contents (
  id text PRIMARY KEY,
  task_id text,
  channel text NOT NULL,
  format text NOT NULL,
  variants jsonb NOT NULL,
  used_asset_ids jsonb NOT NULL,
  compliance jsonb,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contents_task ON contents(task_id);

CREATE TABLE IF NOT EXISTS assets (
  id text PRIMARY KEY,
  kind text NOT NULL,
  type text NOT NULL,
  title text NOT NULL,
  body text,
  file_path text,
  channel text,
  tags jsonb NOT NULL,
  task_id text,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_kind ON assets(kind);

CREATE TABLE IF NOT EXISTS publish_records (
  id text PRIMARY KEY,
  task_id text NOT NULL,
  channel text NOT NULL,
  url text NOT NULL,
  utm_campaign text,
  published_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_publish_task ON publish_records(task_id);

CREATE TABLE IF NOT EXISTS metric_entries (
  id text PRIMARY KEY,
  publish_record_id text NOT NULL,
  captured_at bigint NOT NULL,
  data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_metrics_publish ON metric_entries(publish_record_id);

CREATE TABLE IF NOT EXISTS weekly_reviews (
  id text PRIMARY KEY,
  week_start text NOT NULL,
  summary text NOT NULL,
  findings jsonb NOT NULL,
  decisions jsonb NOT NULL,
  next_week_focus text NOT NULL,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id text PRIMARY KEY,
  title text NOT NULL,
  created_at bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id text PRIMARY KEY,
  session_id text NOT NULL,
  role text NOT NULL,
  content text NOT NULL,
  tool_name text,
  created_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id);

-- 客户端设备态指针(active_line / active_profile_id / active_session_id / last_page_text)
CREATE TABLE IF NOT EXISTS tenant_kv (
  key text PRIMARY KEY,
  value text NOT NULL
);
