-- 账号级数据的历史快照(2026-09-28,docs/46 §6)
--
-- 与客户端 SQLite 的同构建表成对(三端 schema 必须一致,见 CLAUDE.md):
-- - packages/core/src/db/schema.ts 的 accountStatSnapshots
-- - apps/desktop/src/main/migrations.ts 的 MIGRATIONS 末位块
--
-- 为什么要这张表:`media_accounts` 上的 follower_count 等 5 列只存**当前**值,
-- 每次刷新都被覆盖。于是「这周粉丝涨了多少」这种最基本的问题反而答不了 ——
-- 画不出账号趋势的原因不是没数据,是数据被自己覆盖掉了。
--
-- 只存四个累计数,不含 creator_overview:后者是平台算好的一段区间(近 30 日),
-- 不是时间点上的值,混进同一条曲线会变成两种口径叠在一起。
--
-- 每次刷新追加一行,不做 upsert —— 同一时刻重复刷新产生两行是可以接受的
-- (读端按 captured_at 去重),而 upsert 会把"刷新了两次"抹成一次。

CREATE TABLE IF NOT EXISTS account_stat_snapshots (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  profile_id text NOT NULL,
  captured_at bigint NOT NULL,
  follower_count bigint,
  following_count bigint,
  note_count bigint,
  total_likes bigint
);

CREATE INDEX IF NOT EXISTS idx_account_snapshots_account ON account_stat_snapshots(account_id);
