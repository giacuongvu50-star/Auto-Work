-- 评审 #177 ②段打通平台:media_accounts(媒体账号元数据)+ publish_jobs(自动发布队列)。
-- 双端同构:`apps/site/lib/db/tenantSchema.ts`(drizzle)+ 本文件(SQL)。
-- 列名/类型与 packages/core/src/db/schema.ts + apps/desktop/src/main/migrations.ts v4 对齐。
--
-- 数据例外(§3.10):media_accounts 仅元数据上云,cookie 文件本体留客户端本地
-- (userData/accounts/<accountId>/)。publish_jobs 调度器在客户端主进程跑,服务端镜像仅
-- 为多设备同步与重试状态留痕。
--
-- 顺序说明:本迁移放在 0005(删幽灵 default)之后。新租户跑 0001~0006 时,0005 的
-- NOT EXISTS 列表引用 10 张业务表(都已建)无问题;新增的 media_accounts /
-- publish_jobs 首次出现,后续如果有 default 行残留(从更早 schema 升级),由
-- 0007 防御性清理覆盖。

CREATE TABLE media_accounts (
  id text PRIMARY KEY,
  profile_id text NOT NULL,
  channel text NOT NULL,
  display_name text NOT NULL,
  profile_url text,
  last_health_check_at bigint,
  consent_at bigint,
  consecutive_failures bigint NOT NULL DEFAULT 0,
  auto_disabled boolean NOT NULL DEFAULT false,
  created_at bigint NOT NULL
);
CREATE INDEX idx_media_accounts_profile ON media_accounts(profile_id);

CREATE TABLE publish_jobs (
  id text PRIMARY KEY,
  task_id text NOT NULL,
  profile_id text NOT NULL,
  account_id text NOT NULL,
  channel text NOT NULL,
  status text NOT NULL,
  scheduled_at bigint NOT NULL,
  started_at bigint,
  finished_at bigint,
  attempt_count bigint NOT NULL DEFAULT 0,
  last_error text,
  publish_record_id text,
  payload jsonb NOT NULL,
  created_at bigint NOT NULL
);
CREATE INDEX idx_jobs_p_status ON publish_jobs(profile_id, status);
CREATE INDEX idx_jobs_scheduled ON publish_jobs(scheduled_at);