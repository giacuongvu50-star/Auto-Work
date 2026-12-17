import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPgAvailable, newPgClient, pgUrl } from "./__tests__/setup";
import { resetPool } from "@/lib/db/client";

/**
 * contentRepo.ts:官网内容单行表(id=1)upsert。
 *
 * 关键不变量:
 * - 无行 → 返回 DEFAULT_CONTENT(见 @/lib/siteContent)
 * - 有行 → 返回该行的内容
 * - 写操作 upsert(id=1 唯一)
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("contentRepo(contentRepo.ts — 官网内容单行表)", () => {
  let client: import("pg").Client;

  beforeAll(async () => {
    // PR #224 续:跑 suite 时 api/v1/* 测试文件的 setupApiTests 在 teardown 后
    // 会留下指向已 DROP 的 per-file DB 的全局 pool + DATABASE_URL env。
    // contentRepo 不走 setupApiTests,直接读 env 会踩到那个脏状态。
    // 这里主动 reset + 切回 master(setupPg 走 master + 0001/0002 已 apply),然后
    // 跑自己的 client 路径。
    await resetPool();
    process.env.DATABASE_URL = pgUrl();  // = master URL(gravity_test)
    client = newPgClient();
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
    await resetPool();
  });

  it("无行:返回 DEFAULT_CONTENT(从 siteContent 模块 fallback)", async () => {
    // 清掉表
    await client.query("TRUNCATE site_content");

    const { getSiteContentFromDb } = await import("./contentRepo");
    const got = await getSiteContentFromDb();
    expect(got.announcement).toBe(""); // DEFAULT_CONTENT 默认空
    expect(got.version).toBeTruthy();
  });

  it("有行:返回数据库里的内容", async () => {
    await client.query("TRUNCATE site_content");
    await client.query(
        "INSERT INTO site_content (id, announcement, version, download_win_url, download_mac_url) VALUES ($1, $2, $3, $4, $5)",
        [1, "维护通知", "0.2.0", "https://example.com/win.exe", "https://example.com/mac.dmg"],
      );

    const { getSiteContentFromDb } = await import("./contentRepo");
    const got = await getSiteContentFromDb();
    expect(got).toEqual({
      announcement: "维护通知",
      version: "0.2.0",
      downloadWinUrl: "https://example.com/win.exe",
      downloadMacUrl: "https://example.com/mac.dmg",
    });
  });

  it("save:首次写 → INSERT;再次写同 id → UPDATE(updated_at 推进)", async () => {
    await client.query("TRUNCATE site_content");

    const { saveSiteContentToDb } = await import("./contentRepo");
    await saveSiteContentToDb({
      announcement: "v1",
      version: "0.1.0",
      downloadWinUrl: "win",
      downloadMacUrl: "mac",
    });

    const after1 = await client.query<{ updated_at: Date }>(
      "SELECT updated_at FROM site_content WHERE id = 1",
    );
    expect(after1.rows).toHaveLength(1);

    // 等 5ms 让 updated_at 有可能推进(同 ms 时也可能不变)
    await new Promise((r) => setTimeout(r, 5));

    await saveSiteContentToDb({
      announcement: "v2",
      version: "0.1.1",
      downloadWinUrl: "win2",
      downloadMacUrl: "mac2",
    });

    const after2 = await client.query<{ announcement: string; updated_at: Date }>(
      "SELECT announcement, updated_at FROM site_content WHERE id = 1",
    );
    expect(after2.rows).toHaveLength(1); // 还是单行
    expect(after2.rows[0].announcement).toBe("v2");
    expect(after2.rows[0].updated_at.getTime()).toBeGreaterThanOrEqual(after1.rows[0].updated_at.getTime());
  });
});