import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, desc, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { metricEntries, planTasks, publishRecords } from "@/lib/db/tenantSchema";
import { latestAvailableMetric, type MetricEntry } from "@gravity/core";

export const runtime = "nodejs";

/** 发布总览:发布记录 + 所属任务 + 最新指标(对应 listPublishOverview,按活跃档案隔离) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ overview: [] });

    // **已确认删除的作品不进总览**(2026-09-23)。它们不是「当前在平台上的作品」:
    // 采集面板会拿这份数据给用户挑作品(挑到一条平台上已经没有的,采集必然失败),
    // 渠道计数与指标汇总也会被它们撑大。历史留在任务详情里(那边标着「已删除/已替换」),
    // 那才是它该待的地方。
    const records = await db
      .select()
      .from(publishRecords)
      .where(and(eq(publishRecords.profileId, profileId), isNull(publishRecords.deletedAt)))
      .orderBy(desc(publishRecords.publishedAt));
    if (records.length === 0) return NextResponse.json({ overview: [] });

    const taskRows = await db.select().from(planTasks).where(eq(planTasks.profileId, profileId));
    const taskById = new Map(taskRows.map((t) => [t.id, t]));

    const metricRows = await db.select().from(metricEntries).where(eq(metricEntries.profileId, profileId)).orderBy(desc(metricEntries.capturedAt));
    const metricsByRecord = new Map<string, MetricEntry[]>();
    for (const m of metricRows) {
      const entries = metricsByRecord.get(m.publishRecordId) ?? [];
      entries.push({ ...m.data, id: m.id, profileId: m.profileId, publishRecordId: m.publishRecordId, capturedAt: m.capturedAt });
      metricsByRecord.set(m.publishRecordId, entries);
    }

    return NextResponse.json({
      overview: records.map((r) => ({
        record: r,
        task: taskById.get(r.taskId) ?? null,
        latestMetric: latestAvailableMetric(metricsByRecord.get(r.id) ?? []),
      })),
    });
  });
}
