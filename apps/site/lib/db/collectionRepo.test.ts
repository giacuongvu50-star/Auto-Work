import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import type { Client } from "pg";
import { COLLECTION_VERSION, type CollectionBatch } from "@gravity/core";
import { isPgAvailable, newPgClient, pgUrl } from "./__tests__/setup";
import { resetPool } from "./client";
import { CollectionError, ingestCollection } from "./collectionRepo";
import { __resetTenantMigrationCacheForTests, withTenant } from "./tenantDb";

/**
 * collectionRepo.ts:ingestCollection(评审 #271 配套)
 *
 * 关键不变量:
 * - 必须有活跃档案,且与 batch.profileId 一致
 * - 账号 / 作品都属于当前档案(跨档案 404)
 * - 账号与作品 channel 必须等于 batch.platform
 * - 账号主页 URL 里的小红书 id === sourceAccountId === loggedAccountId
 * - 采集报告 noteId 必须等于 publish_record.url 里的 noteId
 * - 写入 metric_entries(id 摘要化,onConflictDoNothing);同批次重传 duplicate=true
 * - 同批次内容不同 → 409 digest 冲突(防重放)
 *
 * 连接:文件内共用一个已 connect 的 pg Client(master 库);被测函数经 withTenant
 * 拿到真实 TenantDb。小红书 id 必须是 24 位十六进制(xhsId 的校验规则)。
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

const ACCOUNT_XHS_ID = "a".repeat(24);
const NOTE_ID = "b".repeat(24);

let client: Client;
const createdUsers: string[] = [];

interface Seeded {
  userId: string;
  schema: string;
  accountId: string;
  recordId: string;
}

async function seed(): Promise<Seeded> {
  const userId = `user_${randomBytes(6).toString("hex")}`;
  createdUsers.push(userId);
  await client.query(
    `INSERT INTO users (id, email, password_hash, created_at) VALUES ($1, $2, 'h', now())`,
    [userId, `${userId}@test.com`],
  );
  // 走 withTenant 空回调:建租户 schema 并跑完租户迁移
  await withTenant(userId, async () => {});
  const schema = `"tenant_${userId}"`;
  const now = Date.now();
  await client.query(
    `INSERT INTO ${schema}.profiles (id, kind, data, created_at, updated_at) VALUES ('p-1', 'product', '{}', $1, $1)`,
    [now],
  );
  await client.query(
    `INSERT INTO ${schema}.media_accounts
     (id, profile_id, channel, display_name, profile_url, auto_disabled, consecutive_failures, created_at)
     VALUES ('acc-1', 'p-1', 'xiaohongshu', 'acc', $1, false, 0, $2)`,
    [`https://www.xiaohongshu.com/user/profile/${ACCOUNT_XHS_ID}`, now],
  );
  await client.query(
    `INSERT INTO ${schema}.publish_records (id, task_id, profile_id, channel, url, published_at)
     VALUES ('rec-1', 't-1', 'p-1', 'xiaohongshu', $1, $2)`,
    [`https://www.xiaohongshu.com/explore/${NOTE_ID}`, now],
  );
  await client.query(`INSERT INTO ${schema}.tenant_kv (key, value) VALUES ('active_profile_id', 'p-1')`);
  return { userId, schema, accountId: "acc-1", recordId: "rec-1" };
}

function batchFor(s: Seeded): CollectionBatch {
  const now = Date.now();
  return {
    protocolVersion: COLLECTION_VERSION,
    taskId: "t-1",
    batchId: "1",
    profileId: "p-1",
    accountId: s.accountId,
    publishRecordId: s.recordId,
    platform: "xiaohongshu",
    sourceAccountId: ACCOUNT_XHS_ID,
    loggedAccountId: ACCOUNT_XHS_ID,
    noteId: NOTE_ID,
    capturedAt: now,
    adapterVersion: "xhs-visible-2",
    scope: "lifetime",
    metrics: {
      likes: { value: 100, rawText: "100", precision: "exact", missingReason: null },
      favorites: { value: 50, rawText: "50", precision: "exact", missingReason: null },
      comments: { value: 10, rawText: "10", precision: "exact", missingReason: null },
    },
  };
}

function ingest(userId: string, batch: CollectionBatch) {
  return withTenant(userId, (db) => ingestCollection(db, batch));
}

skipIfNoPg("ingestCollection(评审 #271 配套)", () => {
  beforeAll(async () => {
    // 前面的 API 测试文件可能把 DATABASE_URL 留在别的库上,先 reset 再切回 master
    await resetPool();
    process.env.DATABASE_URL = pgUrl();
    client = newPgClient();
    await client.connect();
  });

  afterEach(async () => {
    for (const userId of createdUsers.splice(0)) {
      await client.query(`DROP SCHEMA IF EXISTS "tenant_${userId}" CASCADE`);
      await client.query(`DELETE FROM users WHERE id = $1`, [userId]);
    }
    __resetTenantMigrationCacheForTests();
  });

  afterAll(async () => {
    await client.end();
    await resetPool();
  });

  it("标题与指标原子同步，旧批次、无标题批次及重传不回退标题", async () => {
    const s = await seed();
    const batch = {...batchFor(s), capturedAt: Date.now()-1000, title:'平台标题'};
    const read = async () => (await client.query(`SELECT title, url FROM ${s.schema}.publish_records WHERE id=$1`,[s.recordId])).rows[0];
    await ingest(s.userId, batch);
    expect(await read()).toEqual({title:'平台标题',url:`https://www.xiaohongshu.com/explore/${NOTE_ID}`});
    await ingest(s.userId, {...batch,taskId:'new',capturedAt:batch.capturedAt+100,title:'新标题'});
    await ingest(s.userId, batch);
    await ingest(s.userId, {...batch,taskId:'old',capturedAt:batch.capturedAt-100,title:'旧标题'});
    const {title, ...withoutTitle} = batch;
    await ingest(s.userId, {...withoutTitle,taskId:'legacy',capturedAt:batch.capturedAt+200});
    expect((await read()).title).toBe('新标题');
    await expect(ingest(s.userId,{...batch,title:'冲突标题'})).rejects.toMatchObject({status:409});
    await expect(ingest(s.userId,{...batch,taskId:'wrong',noteId:'c'.repeat(24),title:'错误作品'})).rejects.toMatchObject({status:409});
    expect((await read()).title).toBe('新标题');
    expect((await client.query(`SELECT count(*)::int AS n FROM ${s.schema}.metric_entries`)).rows[0].n).toBe(4);
  });

  it("正常采集 → 回执 + 写入 metric_entries", async () => {
    const s = await seed();
    const r = await ingest(s.userId, batchFor(s));
    expect(r).toMatchObject({ taskId: "t-1", batchId: "1", duplicate: false, completeness: "complete" });
    expect(r.metricEntryId).toMatch(/^collect_/);

    const row = await client.query<{ publish_record_id: string; data: { likes?: number } }>(
      `SELECT publish_record_id, data FROM ${s.schema}.metric_entries WHERE id = $1`,
      [r.metricEntryId],
    );
    expect(row.rows).toHaveLength(1);
    expect(row.rows[0].publish_record_id).toBe(s.recordId);
    expect(row.rows[0].data.likes).toBe(100);
  });

  it("同批次原样重传 → duplicate=true,只有一行", async () => {
    const s = await seed();
    const batch = batchFor(s);
    const r1 = await ingest(s.userId, batch);
    const r2 = await ingest(s.userId, batch);
    expect(r1.duplicate).toBe(false);
    expect(r2.duplicate).toBe(true);
    expect(r2.metricEntryId).toBe(r1.metricEntryId);

    const count = await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${s.schema}.metric_entries`);
    expect(Number(count.rows[0].n)).toBe(1);
  });

  it("有指标缺失 → completeness=partial", async () => {
    const s = await seed();
    const batch = batchFor(s);
    batch.metrics.likes = { value: null, rawText: null, precision: "missing", missingReason: "not_visible" };
    const r = await ingest(s.userId, batch);
    expect(r.completeness).toBe("partial");
  });

  it("同批次但内容不同(digest 不一致)→ 409", async () => {
    const s = await seed();
    await ingest(s.userId, batchFor(s));
    const changed = batchFor(s);
    changed.metrics.likes = { value: 999, rawText: "999", precision: "exact", missingReason: null };
    await expect(ingest(s.userId, changed)).rejects.toMatchObject({
      status: 409,
      message: "相同采集批次的内容发生冲突",
    });
  });

  it("作品不属于当前档案 → 404", async () => {
    const s = await seed();
    await client.query(`UPDATE ${s.schema}.publish_records SET profile_id = 'p-B' WHERE id = $1`, [s.recordId]);
    await expect(ingest(s.userId, batchFor(s))).rejects.toMatchObject({
      status: 404,
      message: "账号或作品不属于当前档案",
    });
  });

  it("账号渠道与采集平台不一致 → 409", async () => {
    const s = await seed();
    await client.query(`UPDATE ${s.schema}.media_accounts SET channel = 'zhihu' WHERE id = $1`, [s.accountId]);
    await expect(ingest(s.userId, batchFor(s))).rejects.toMatchObject({
      status: 409,
      message: "账号与作品平台不一致",
    });
  });

  it("登录账号与目标账号不一致(采集报告伪造)→ 409", async () => {
    const s = await seed();
    const batch = batchFor(s);
    batch.loggedAccountId = "c".repeat(24);
    await expect(ingest(s.userId, batch)).rejects.toMatchObject({
      status: 409,
      message: "登录账号或作品作者与目标账号不一致",
    });
  });

  it("采集到的作品 id 与发布记录链接不一致 → 409", async () => {
    const s = await seed();
    const batch = batchFor(s);
    batch.noteId = "d".repeat(24);
    await expect(ingest(s.userId, batch)).rejects.toMatchObject({
      status: 409,
      message: "采集作品与目标作品不一致",
    });
  });

  it("活跃档案已切走 → 409", async () => {
    const s = await seed();
    const batch = batchFor(s);
    batch.profileId = "p-other";
    await expect(ingest(s.userId, batch)).rejects.toBeInstanceOf(CollectionError);
    await expect(ingest(s.userId, batch)).rejects.toMatchObject({
      status: 409,
      message: "活跃档案已切换，请重新发起采集",
    });
  });
});
