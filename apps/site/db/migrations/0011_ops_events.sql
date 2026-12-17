-- 运维事件聚合表(issue #343)
--
-- 起因见 issue #333:去重索引被建成部分索引 → `ON CONFLICT` 永远失败 →
-- `usage_records` 一行都没写进去过,而它在 catch 里只是一条普通 console.error。
-- 发现它靠的是有人去查表,不是因为有信号。
--
-- 这张表就是那个「信号」:内部失败(不该让请求失败、只能落日志的那些)按
-- **时间窗聚合**落在这里,admin 控制台读它。
--
-- ## 为什么是聚合表而不是逐条日志表
--
-- 系统性故障的瞬间,失败是**每笔请求一次** —— 逐条落库会把表灌满,
-- 而那恰恰是最需要看清全貌的时候。按 (kind, window_start) 聚合后,
-- 「一直在失败」表现为**一个窗口里 count 很大**,而不是一百万行。
--
-- ## ⚠️ 唯一约束必须是**普通**唯一索引,不能加 WHERE
--
-- 这是 #333 的直接教训:PostgreSQL **不接受部分索引用作 `ON CONFLICT (col)` 的 arbiter**。
-- 写入侧的 `INSERT ... ON CONFLICT (kind, window_start) DO UPDATE SET count = count + 1`
-- 依赖这个唯一索引 —— 一旦有人给它加上 `WHERE ...`,聚合会静默退回成「每次失败都插一行」,
-- 而且**不会有报错**(如果写成 DO NOTHING 就更糟:连行都不涨)。
--
-- 同理:PG 里 NULL 之间天然互不相等,唯一索引本来就允许任意多行 NULL,
-- 不需要靠部分索引放行某些行(0008 踩过的坑,这里不再踩)。
--
-- 幂等:CREATE TABLE / INDEX IF NOT EXISTS,重跑是空操作。

CREATE TABLE IF NOT EXISTS ops_events (
  id            text PRIMARY KEY,
  /** 事件名,与 lib/opsLog.ts 的 [ops] 事件名一致(如 recordUsage_failed)。
      改名字 = 历史数据断成两种,别改。 */
  kind          text NOT NULL,
  /** 该时间窗内累计次数。同窗口再失败是 +1,不是新增行 */
  count         integer NOT NULL DEFAULT 0,
  /** 时间窗起点(按分钟取整),与 kind 一起构成唯一键 */
  window_start  timestamptz NOT NULL,
  /** 最近一次的字段摘录(定位根因用),不参与聚合 */
  sample_detail jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now()
);

-- 唯一索引,用于 ON CONFLICT 聚合。**不要加 WHERE**(见文件头)
CREATE UNIQUE INDEX IF NOT EXISTS uq_ops_events_kind_window
  ON ops_events(kind, window_start);

-- admin 读「最近的健康状态」走这个
CREATE INDEX IF NOT EXISTS idx_ops_events_window
  ON ops_events(window_start DESC);
