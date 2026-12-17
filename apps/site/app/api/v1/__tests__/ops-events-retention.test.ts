import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { pg, setupApiTests, teardownApiTests } from "./helpers";

/**
 * 运维事件保留期清理(issue #343 的 follow-up)
 *
 * 只钉一条不变量:**只删该删的** —— 超期的删掉,没超期的一行不动。
 * 它是个 DELETE,没有「差不多对」这个档位:删多一行就是丢了排查线索,
 * 删少了就是表继续涨。
 *
 * 相关:`lib/opsEvents.ts`(写入侧)、`lib/admin/queries.ts` 的 `getOpsHealth`(读侧)。
 * 保留期常量在两处出现(路由里的 `RETENTION_DAYS` 与本文件的 `30`),是有意的 ——
 * 测试写死 30 才测得出「改常量时边界跟着变」。
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;
const SECRET = "test-cron-secret";

skipIfNoPg("cron/ops-events-retention", () => {
  beforeAll(async () => {
    await setupApiTests();
    process.env.CRON_SECRET = SECRET;
  });

  afterAll(async () => {
    delete process.env.CRON_SECRET;
    await teardownApiTests();
  });

  /** 带密钥调一次清理。密钥传 null 表示不带这个 header */
  async function runCleanup(secret: string | null = SECRET) {
    const { POST } = await import("../cron/ops-events-retention/route");
    return POST(
      new Request("http://localhost/api/v1/cron/ops-events-retention", {
        method: "POST",
        headers: secret ? { "x-cron-secret": secret } : {},
      }),
    );
  }

  const ids = async (): Promise<string[]> =>
    ((await pg().query(`SELECT id FROM ops_events ORDER BY id`)).rows as { id: string }[]).map((r) => r.id);

  it("删掉超过 30 天的,留下没超期的", async () => {
    await pg().query(`
      INSERT INTO ops_events (id, kind, count, window_start) VALUES
        ('old',  't', 1, now() - interval '31 days'),
        ('edge', 't', 1, now() - interval '29 days')
    `);

    const res = await runCleanup();
    expect(res.status).toBe(200);
    expect((await res.json()).deleted).toBe(1);
    // **边界的两侧都要看**:只断言「old 没了」的话,一个把所有行都删掉的实现也能过
    expect(await ids()).toEqual(["edge"]);
  });

  it("没有超期行时删 0 行,不报错", async () => {
    const res = await runCleanup();
    expect(res.status).toBe(200);
    expect((await res.json()).deleted).toBe(0);
    expect(await ids()).toEqual(["edge"]);
  });

  it("密钥不对 → 403,且**一行都不动**", async () => {
    await pg().query(
      `INSERT INTO ops_events (id, kind, count, window_start) VALUES ('x','t',1, now() - interval '90 days')`,
    );

    const res = await runCleanup("wrong");
    expect(res.status).toBe(403);
    // 「拒绝了」不等于「没做」—— 必须确认数据确实没动
    expect(await ids()).toEqual(["edge", "x"]);
  });

  it("没配 CRON_SECRET 时拒绝跑,而不是当成没鉴权", async () => {
    // 配错环境的服务端不该把这条 DELETE 敞开放着
    const saved = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    try {
      const res = await runCleanup();
      expect(res.status).toBe(500);
      expect(await ids()).toEqual(["edge", "x"]);
    } finally {
      process.env.CRON_SECRET = saved;
    }
  });
});
