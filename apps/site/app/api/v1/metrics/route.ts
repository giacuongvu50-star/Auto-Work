import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { metricEntries, publishRecords } from "@/lib/db/tenantSchema";
import type { MetricEntry } from "@gravity/core";

export const runtime = "nodejs";

/**
 * 某条作品的**指标历史**(趋势图要它,docs/46)。
 *
 * 只给这一条记录的快照,按时间升序 —— 图表要的是时间序,而不是「最近 N 条」。
 * `latestMetric` 那条路(`/publishes/overview`)只回最后一条,画不出变化。
 *
 * 档案边界由 `metric_entries.profile_id` 兜住:别的档案的记录 id 传进来也查不到东西。
 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const recordId = new URL(req.url).searchParams.get("recordId") ?? "";
  if (!recordId) return jsonError("缺少 recordId");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ entries: [] });
    const [record] = await db.select({ id: publishRecords.id }).from(publishRecords).where(and(eq(publishRecords.id, recordId), eq(publishRecords.profileId, profileId)));
    if (!record) return NextResponse.json({ entries: [] });
    const rows = await db
      .select()
      .from(metricEntries)
      .where(and(eq(metricEntries.publishRecordId, recordId), eq(metricEntries.profileId, profileId)))
      .orderBy(asc(metricEntries.capturedAt));
    return NextResponse.json({
      entries: rows.map((row) => ({
        ...(row.data as Partial<MetricEntry>),
        id: row.id,
        publishRecordId: row.publishRecordId,
        capturedAt: row.capturedAt,
      })),
    });
  });
}

/** 记录指标(对应 addMetricEntry,幂等) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const e = body.entry as Partial<MetricEntry> | undefined;
  if (!e || typeof e.id !== "string" || typeof e.publishRecordId !== "string") return jsonError("指标数据不合法");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("没有活跃档案");
    const [record] = await db.select({ id: publishRecords.id }).from(publishRecords).where(and(eq(publishRecords.id, e.publishRecordId!), eq(publishRecords.profileId, profileId)));
    if (!record) return jsonError("当前工作空间中没有该作品", 404);
    const entryRow: {
      id: string;
      publishRecordId: string;
      profileId: string;
      capturedAt: number;
      data: Partial<MetricEntry>;
    } = {
      id: e.id as string,
      publishRecordId: e.publishRecordId as string,
      profileId,
      capturedAt: e.capturedAt ?? Date.now(),
      data: e as Partial<MetricEntry>,
    };
    const inserted = await db.insert(metricEntries).values(entryRow).onConflictDoNothing().returning({ id: metricEntries.id });
    if (!inserted.length) {
      const [existing] = await db.select().from(metricEntries).where(and(eq(metricEntries.id, entryRow.id), eq(metricEntries.profileId, profileId)));
      if (!existing || existing.publishRecordId !== entryRow.publishRecordId) return jsonError("指标编号已被占用，请重新保存", 409);
    }
    return NextResponse.json({ ok: true });
  });
}
