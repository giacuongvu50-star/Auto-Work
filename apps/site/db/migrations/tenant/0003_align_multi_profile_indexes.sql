-- 多档案 schema/迁移对齐(ORANGE #7,#100 复审反馈):
-- 1. 补齐 0002 缺建的 3 个索引(lib/db/tenantSchema.ts 声明了,0002 迁移未建);
--    DELETE /profiles/[id] 顺序清表时 plans / plan_tasks / metric_entries 三个表
--    全表扫,补上索引后走 profile_id 索引。
-- 2. 收紧 plans / plan_tasks / metric_entries 的 profile_id 到 NOT NULL
--    (schema 声明 .notNull(),0002 加的是可空列 — 漂移;先兜底 NULL 再 SET NOT NULL)。
--
-- 列名与 lib/db/tenantSchema.ts 保持一致(CLAUDE.md §硬性约束);由 tenantDb.ts
-- 包裹在事务 + SET search_path 内执行,幂等。

-- 0. 兜底残余 NULL(理论 0002 已全部填到 'default',保险起见再跑一次)
UPDATE plans            SET profile_id = 'default' WHERE profile_id IS NULL;
UPDATE plan_tasks       SET profile_id = 'default' WHERE profile_id IS NULL;
UPDATE metric_entries   SET profile_id = 'default' WHERE profile_id IS NULL;

-- 1. 索引补齐(IF NOT EXISTS 幂等)
-- owner 反馈点名的 3 处:plans / plan_tasks / metric_entries。
-- 顺手把 schema 声明但 0002 也没建的 diagnoses / strategies 一并补,达成 schema 与迁移完全对齐(CLAUDE.md §硬性约束)。
CREATE INDEX IF NOT EXISTS idx_plans_profile       ON plans(profile_id);
CREATE INDEX IF NOT EXISTS idx_plan_tasks_profile  ON plan_tasks(profile_id);
CREATE INDEX IF NOT EXISTS idx_metrics_profile     ON metric_entries(profile_id);
CREATE INDEX IF NOT EXISTS idx_diagnoses_profile   ON diagnoses(profile_id);
CREATE INDEX IF NOT EXISTS idx_strategies_profile  ON strategies(profile_id);

-- 2. profile_id 收紧到 NOT NULL,drizzle-schema 对齐
ALTER TABLE plans           ALTER COLUMN profile_id SET NOT NULL;
ALTER TABLE plan_tasks      ALTER COLUMN profile_id SET NOT NULL;
ALTER TABLE metric_entries  ALTER COLUMN profile_id SET NOT NULL;
