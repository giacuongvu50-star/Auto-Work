-- usage_records 的去重索引改成**非部分**唯一索引(public schema)
-- 配套:docs/24 §5.2 的 DDL(本来就没写 WHERE)+ 排查 #330 时发现的真问题
--
-- 问题:0003 建的是部分唯一索引(`WHERE request_dedupe_key IS NOT NULL`),而 PostgreSQL
-- **不允许部分索引用作 `ON CONFLICT (col)` 的 arbiter** —— `recordUsage` 的
-- `onConflictDoNothing({ target: requestDedupeKey })` 因此每次都失败:
--
--   error: there is no unique or exclusion constraint matching the ON CONFLICT specification
--
-- 这个错误被 route 的 catch 吞成一条日志,于是 `usage_records` **一行都没写进去过**
-- (2026-09-21 在 gravity_dev 上核实:索引是部分的,表 0 行)。对账数据因此整体缺失。
--
-- 为什么原来的 WHERE 是多余的:PG 里 NULL 之间天然互不相等,唯一索引本来就允许任意多行
-- NULL —— 不需要靠部分索引放行手动录入(无 dedupe key)的那些行。
--
-- ⚠️ 第 2 步在表里已有重复 key 时**会失败**。那是该人工看一眼的情况,不要为了让它过去
-- 而删数据或退回部分索引 —— 那等于把问题再藏回去。
DROP INDEX IF EXISTS usage_records_dedupe_idx;
CREATE UNIQUE INDEX IF NOT EXISTS usage_records_dedupe_idx
  ON usage_records(request_dedupe_key);
