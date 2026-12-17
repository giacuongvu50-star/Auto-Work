import { accountInProfile } from "@/lib/db/mediaAccountScope";
import { workspaceKey } from "@/lib/db/workspaceContext";
import { createHash } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { collectionCanonical, COLLECTION_KEYS, idParserFor, type CollectionBatch, type CollectionReceipt, type MetricEntry } from "@gravity/core";
import type { TenantDb } from "./tenantDb";
import { mediaAccounts, metricEntries, publishRecords, profiles, tenantKv } from "./tenantSchema";

export class CollectionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** 复用现有 metric_entries 的 JSONB 元数据，不建新表或本地库。 */
export async function ingestCollection(db: TenantDb, batch: CollectionBatch): Promise<CollectionReceipt> {
  return db.transaction(async (tx) => {
    const [active] = await tx.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).for("share");
    const profileId = active?.value;
    if (!profileId || profileId !== batch.profileId) throw new CollectionError(409, "活跃档案已切换，请重新发起采集");
    const [profile] = await tx.select().from(profiles).where(and(eq(profiles.id, profileId), isNull(profiles.deletedAt))).for("share");
    if (!profile) throw new CollectionError(409, "目标档案已归档或不存在");
    const [account] = await tx.select().from(mediaAccounts).where(and(eq(mediaAccounts.id, batch.accountId), accountInProfile(profileId))).for("share");
    const [record] = await tx.select().from(publishRecords).where(and(eq(publishRecords.id, batch.publishRecordId), eq(publishRecords.profileId, profileId), isNull(publishRecords.deletedAt))).for("update");
    if (!account || !record) throw new CollectionError(404, "账号或作品不属于当前档案");
    if (account.channel !== batch.platform || record.channel !== batch.platform) throw new CollectionError(409, "账号与作品平台不一致");
    if (record.accountId && record.accountId !== account.id) throw new CollectionError(409, "作品属于另一个媒体账号");
    // 按**批次自带的渠道**解析链接,不写死某个平台的规则。写死的后果是:新渠道的批次在
    // 客户端一路校验全过,到这里一律 409「身份不一致」—— 采集到了却存不进去,最难查的那种。
    // 渠道一致性上面第 22 行已经核对过了,这里用 `batch.platform` 与账号/作品同源。
    const parsers = idParserFor(batch.platform);
    const expected = parsers?.account(account.profileUrl) ?? null;
    if (!expected || expected !== batch.sourceAccountId || expected !== batch.loggedAccountId) throw new CollectionError(409, "登录账号或作品作者与目标账号不一致");
    if (parsers?.content(record.url) !== batch.noteId) throw new CollectionError(409, "采集作品与目标作品不一致");

    const digest = createHash("sha256").update(collectionCanonical(batch)).digest("hex");
    const id = "collect_" + createHash("sha256").update(JSON.stringify([profileId, batch.taskId, batch.batchId])).digest("hex");
    const completeness = Object.values(batch.metrics).every((m) => m.value !== null) ? "complete" : "partial";
    const data: MetricEntry = {
      id, profileId, publishRecordId: record.id, capturedAt: batch.capturedAt,
      collection: {
        taskId: batch.taskId, batchId: batch.batchId, accountId: account.id,
        sourceAccountId: batch.sourceAccountId, noteId: batch.noteId,
        adapterVersion: batch.adapterVersion, scope: batch.scope, source: "visible_page",
        completeness, metrics: batch.metrics, digest,
      },
    };
    for (const k of COLLECTION_KEYS) {
      const value = batch.metrics[k].value;
      if (value !== null) data[k] = value;
    }
    if (batch.metrics.views?.value !== null && batch.metrics.views?.value !== undefined) data.views = batch.metrics.views.value;
    const inserted = await tx.insert(metricEntries).values({ id, profileId, publishRecordId: record.id, capturedAt: batch.capturedAt, data }).onConflictDoNothing().returning({ id: metricEntries.id });
    if (!inserted.length) {
      const [existing] = await tx.select().from(metricEntries).where(eq(metricEntries.id, id));
      if (existing?.data.collection?.digest !== digest) throw new CollectionError(409, "相同采集批次的内容发生冲突");
    }
    if (inserted.length && batch.title) {
      // 锁住作品后再比较采集时间，旧批次或重传不能回退已同步的标题。
      const [latest] = await tx.select({ capturedAt: metricEntries.capturedAt }).from(metricEntries)
        .where(and(eq(metricEntries.publishRecordId, record.id), eq(metricEntries.profileId, profileId)))
        .orderBy(desc(metricEntries.capturedAt)).limit(1);
      if (latest?.capturedAt === batch.capturedAt) {
        await tx.update(publishRecords).set({ title: batch.title }).where(eq(publishRecords.id, record.id));
      }
    }
    // transaction() 完成 COMMIT 后，调用者才会拿到这份回执。
    return { taskId: batch.taskId, batchId: batch.batchId, metricEntryId: id, duplicate: !inserted.length, completeness };
  });
}
