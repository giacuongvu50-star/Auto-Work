import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isPgAvailable, newPgClient, pgUrl } from "./db/__tests__/setup";
import { resetPool } from "./db/client";
import { getOpsHealth } from "./admin/queries";
import { opsWindowStart, recordOpsEvent } from "./opsEvents";

/**
 * opsEvents.ts:运维事件聚合(issue #343)
 *
 * 关键不变量:
 * - 同一 (kind, 时间窗) 内重复调用是**累加 count**,不是新增行 —— 否则系统性故障的
 *   瞬间会把表灌满,而那正是最需要看清全貌的时候;
 * - 跨时间窗是新行;
 * - **唯一索引不能是部分索引**:PostgreSQL 不接受部分索引用作 `ON CONFLICT` 的 arbiter,
 *   而那会让累加静默失效。这正是 issue #333 的根因(那次 `usage_records` 至今 0 行)。
 *
 * 若 Docker daemon 不可用,全部 skip(已知预期,CI 跑全)。
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("opsEvents(issue #343)", () => {
  let client: import("pg").Client;

  beforeAll(async () => {
    await resetPool();
    process.env.DATABASE_URL = pgUrl();
    client = newPgClient();
    await client.connect();
    // 直接应用迁移文件本身 —— 顺带验证这段 SQL 是能跑的(PG 建表语法错误会在这里炸)
    const sql = readFileSync(
      path.resolve(__dirname, "../db/migrations/0011_ops_events.sql"),
      "utf-8",
    );
    await client.query(sql);
  });

  afterAll(async () => {
    await client?.end();
    await resetPool();
  });

  beforeEach(async () => {
    await client.query("DELETE FROM ops_events");
  });

  const count = async (): Promise<number> => {
    const r = await client.query("SELECT COUNT(*)::int AS n FROM ops_events");
    return r.rows[0].n as number;
  };

  it("同一时间窗内重复调用是累加,不新增行", async () => {
    await recordOpsEvent("t_evt", { a: 1 });
    await recordOpsEvent("t_evt", { a: 2 });
    await recordOpsEvent("t_evt", { a: 3 });

    expect(await count()).toBe(1);
    const r = await client.query("SELECT kind, count FROM ops_events");
    expect(r.rows[0]).toMatchObject({ kind: "t_evt", count: 3 });
  });

  it("摘录覆盖成最近一次 —— 要的是「现在长什么样」", async () => {
    await recordOpsEvent("t_evt", { err: "第一次" });
    await recordOpsEvent("t_evt", { err: "第二次" });
    const r = await client.query("SELECT sample_detail FROM ops_events");
    expect(r.rows[0].sample_detail).toMatchObject({ err: "第二次" });
  });

  it("跨时间窗是新行", async () => {
    // 直接塞一条「一小时前」的行(recordOpsEvent 不会自己往回写),再记一条当前的
    await client.query(
      `INSERT INTO ops_events (id, kind, count, window_start)
       VALUES ('old', 't_evt', 5, now() - interval '1 hour')`,
    );
    await recordOpsEvent("t_evt", { a: 1 });

    expect(await count()).toBe(2);
    const r = await client.query("SELECT count FROM ops_events WHERE id = 'old'");
    // 旧窗口那行不受影响 —— 聚合只认同一个 (kind, window_start)
    expect(r.rows[0].count).toBe(5);
  });

  it("不同 kind 互不干扰", async () => {
    await recordOpsEvent("evt_a", {});
    await recordOpsEvent("evt_b", {});
    await recordOpsEvent("evt_a", {});
    expect(await count()).toBe(2);
    const r = await client.query("SELECT count FROM ops_events WHERE kind = 'evt_a'");
    expect(r.rows[0].count).toBe(2);
  });

  it("⚠️ 唯一索引必须是**普通**唯一索引,不能带 WHERE", async () => {
    // 这条是 issue #333 的根因,值得单独钉死:
    // PostgreSQL **不接受部分索引用作 ON CONFLICT (col) 的 arbiter**。
    // 一旦有人给它加上 WHERE,上面那条「累加」会静默失效 —— 插入抛错被
    // recordOpsEvent 吞成日志(或写成 DO NOTHING 连行都不涨),而**没有任何报错**。
    // 上次就是这么让 usage_records 变成 0 行的。
    const r = await client.query(
      `SELECT indexdef FROM pg_indexes
        WHERE tablename = 'ops_events' AND indexname = 'uq_ops_events_kind_window'`,
    );
    expect(r.rows).toHaveLength(1);
    const def = String(r.rows[0].indexdef);
    expect(def).toMatch(/UNIQUE/i);
    expect(def, `唯一索引变成了部分索引,ON CONFLICT 会静默失效:${def}`).not.toMatch(/WHERE/i);
  });

  it("落在错误的库上要能自己喊出来,而不是静默丢事件", async () => {
    // recordOpsEvent 设计上**不抛错**(它是尽力而为的信号,不该把请求带崩)。
    // 但「表不存在」这类配置错误不能就这么消失 —— 它退化成一条 journald 日志。
    // 这里不断言日志内容(那要靠 spy),只钉住「表不在时不抛」这个契约,
    // 免得有人把它改成 throw 之后,请求路径跟着一起崩。
    await client.query("DROP TABLE ops_events");
    await expect(recordOpsEvent("t_evt", {})).resolves.toBeUndefined();
    // 恢复:后续用例还要用
    const sql = readFileSync(
      path.resolve(__dirname, "../db/migrations/0011_ops_events.sql"),
      "utf-8",
    );
    await client.query(sql);
  });

  describe("getOpsHealth(admin 读侧)", () => {
    it("没有事件时不喊异常", async () => {
      const h = await getOpsHealth();
      expect(h.hasRecentFailure).toBe(false);
      expect(h.recentTotal).toBe(0);
      expect(h.events).toEqual([]);
    });

    it("有事件时给出次数与最近摘录", async () => {
      await recordOpsEvent("recordUsage_failed", { err: "no unique constraint" });
      await recordOpsEvent("recordUsage_failed", { err: "no unique constraint" });

      const h = await getOpsHealth();
      expect(h.hasRecentFailure).toBe(true);
      expect(h.recentTotal).toBe(2);
      expect(h.events).toHaveLength(1);
      expect(h.events[0]).toMatchObject({ kind: "recordUsage_failed", latestCount: 2, recentCount: 2 });
      expect(h.events[0].sampleDetail).toMatchObject({ err: "no unique constraint" });
    });
  });

});

// 单独一段、**不放进 skipIfNoPg**:它是纯函数,本地没 PG 时也该跑。
// 它定义的是「同一时间窗」的边界,而聚合的正确性直接依赖这个边界。
describe("opsWindowStart(纯函数)", () => {
  it("把时刻对齐到整分钟", () => {
    const base = Date.UTC(2026, 8, 22, 10, 30, 0);
    expect(opsWindowStart(base).getTime()).toBe(base);
    expect(opsWindowStart(base + 59_999).getTime()).toBe(base);      // 同窗口
    expect(opsWindowStart(base + 60_000).getTime()).toBe(base + 60_000); // 跨窗口
  });

  it("对齐是向下取整,不会把两条挤进不同窗口", () => {
    const t = Date.UTC(2026, 8, 22, 10, 30, 45, 123);
    const w = opsWindowStart(t).getTime();
    expect(w).toBeLessThanOrEqual(t);
    expect(t - w).toBeLessThan(60_000);
  });
});
