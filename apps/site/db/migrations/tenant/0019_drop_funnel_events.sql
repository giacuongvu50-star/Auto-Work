-- 2026-09-21 移除转化归因(见 docs/02-技术方案.md §3.7 的定位修订):
-- 归因不再单独成页,结论并入 AI 周报,为此服务的客户端埋点 + funnel_events
-- 链路一并删除。原表由 0009_funnel_events.sql 建立,该文件已删除 ——
-- 已应用过的租户不会重放它,新租户也不再需要这张表。
--
-- 幂等:DROP TABLE IF EXISTS 对不存在的表是空操作。已建表的租户在这里收敛掉,
-- 新租户从零跑到本文件时无表可删,同样安静通过。

DROP TABLE IF EXISTS funnel_events;
