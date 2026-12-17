-- 多档案隔离:档案级表冗余直挂 profile_id,素材库软删 deleted_at。
-- 列名与 lib/db/tenantSchema.ts 保持一致;时间存 epoch 毫秒(bigint)。
-- 此文件由 migrate.ts 包裹在事务中执行,schema_migrations 表记录已应用文件名。
-- ADD COLUMN IF NOT EXISTS 自 PG 9.6 起支持,可幂等重跑。

-- 0. default 档案兜底(单档案时代的数据归宿,以及 resetWorkbench 后的 fallback)
-- ⚠️ 设计前提:本节是给「单档案时代已有数据」兜底用的;但 ensureTenantMigrated
--    对全新租户 schema 也照跑一遍,导致每个新注册账号一上来就被种了
--    data='{}' 的空产品档案,后果:
--      1. /workbench/state 的 profile 非空 → 客户端认为已建档;
--      2. B 线(从零起一个号)用户被钉死成 product 档案;
--      3. buildSystemContext 走 product 分支读 profile.problem.slice() → TypeError,
--         新用户发第一条聊天消息即崩(#151 复盘)。
--    由 PR #151 的 0005 在 tenant schema 上清理(删 profiles.default + 清
--    tenant_kv 里的 active_profile_id 指针)。**禁止修改本文件名或在本迁移
--    之后插入新文件,否则 0005 的 NOT EXISTS 条件会失效,default 行无法删除**。
INSERT INTO profiles (id, kind, data, created_at, updated_at)
SELECT 'default', 'product', '{}'::jsonb,
       (EXTRACT(EPOCH FROM now()) * 1000)::bigint,
       (EXTRACT(EPOCH FROM now()) * 1000)::bigint
WHERE NOT EXISTS (SELECT 1 FROM profiles WHERE id = 'default');

-- 0.1 active_profile_id 指向 default(如缺失)
--    与 0 节同理:新租户 schema 上不该有 default 档案,这条 INSERT 同样不该跑。
--    0005 给 tenant_kv 的清理条件是 profiles 表已无 default 行,这里种的指针
--    会同步被清掉。**不要把 value 改成非 default**(否则 0005 不清)。
INSERT INTO tenant_kv (key, value)
SELECT 'active_profile_id', 'default'
WHERE NOT EXISTS (SELECT 1 FROM tenant_kv WHERE key = 'active_profile_id');

-- 1. 加列(幂等)
ALTER TABLE plans            ADD COLUMN IF NOT EXISTS profile_id text;
ALTER TABLE plan_tasks       ADD COLUMN IF NOT EXISTS profile_id text;
ALTER TABLE contents         ADD COLUMN IF NOT EXISTS profile_id text;
ALTER TABLE assets           ADD COLUMN IF NOT EXISTS profile_id text;
ALTER TABLE assets           ADD COLUMN IF NOT EXISTS deleted_at bigint;
ALTER TABLE publish_records  ADD COLUMN IF NOT EXISTS profile_id text;
ALTER TABLE metric_entries   ADD COLUMN IF NOT EXISTS profile_id text;
ALTER TABLE weekly_reviews   ADD COLUMN IF NOT EXISTS profile_id text;
ALTER TABLE chat_sessions    ADD COLUMN IF NOT EXISTS profile_id text;

-- 2. 回填 NULL profile_id 到 default 档案
UPDATE plans            SET profile_id = 'default' WHERE profile_id IS NULL;
UPDATE plan_tasks       SET profile_id = 'default' WHERE profile_id IS NULL;
UPDATE contents         SET profile_id = 'default' WHERE profile_id IS NULL;
UPDATE assets           SET profile_id = 'default' WHERE profile_id IS NULL;
UPDATE publish_records  SET profile_id = 'default' WHERE profile_id IS NULL;
UPDATE metric_entries   SET profile_id = 'default' WHERE profile_id IS NULL;
UPDATE weekly_reviews   SET profile_id = 'default' WHERE profile_id IS NULL;
UPDATE chat_sessions    SET profile_id = 'default' WHERE profile_id IS NULL;

-- 3. 索引(IF NOT EXISTS 自 PG 9.5 起支持)
CREATE INDEX IF NOT EXISTS idx_contents_profile      ON contents(profile_id);
CREATE INDEX IF NOT EXISTS idx_assets_profile        ON assets(profile_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_publish_profile       ON publish_records(profile_id);
CREATE INDEX IF NOT EXISTS idx_reviews_profile       ON weekly_reviews(profile_id);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_profile ON chat_sessions(profile_id);
