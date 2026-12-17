-- 评审 §3 段 PR-C:评论跟进调度持久化(comment_followups)
-- 客户端 + 服务端双存(§3 决策 C),与 apps/desktop/src/main/migrations.ts v7
-- 列名 / 索引 / 唯一约束完全同构。
--
-- scheduler 本期 API 模式短路(if apiMode() return),这张表在服务端当前不被写入;
-- 但 schema 端按约定三端同构,后续 API 模式 scheduler 接入无需再补表。
--
-- 同日去重:uq_followups_comment_day 兜底崩在 tick 中间也不会再生成当天第 2 条,
-- 跨天允许重(昨天被拒可以今天再试)。

CREATE TABLE comment_followups (
  id text PRIMARY KEY,
  profile_id text NOT NULL,
  record_id text NOT NULL,
  comment_id text NOT NULL,
  channel text NOT NULL,
  draft text NOT NULL,
  disclaimer text NOT NULL,
  drafted_at bigint NOT NULL,
  drafted_at_date bigint NOT NULL,
  applied_at bigint,
  created_at bigint NOT NULL
);
CREATE INDEX idx_followups_profile_record ON comment_followups(profile_id, record_id);
CREATE UNIQUE INDEX uq_followups_comment_day ON comment_followups(comment_id, drafted_at_date);