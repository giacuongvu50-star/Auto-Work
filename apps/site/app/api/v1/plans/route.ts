import { CHANNELS, CHANNEL_SELECTABLE_FORMATS, TASK_STATUS_LABELS, parsePlanRevisions, assertPlanTaskRevisable } from '@gravity/core';
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { plans, planTasks, strategies, publishJobs, publishRecords } from "@/lib/db/tenantSchema";
import type { Plan, PlanTask } from "@gravity/core";

export const runtime = "nodejs";
class PlanOwnershipError extends Error {}

/** 某策略的最新计划(对应 getLatestPlan) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const strategyId = new URL(req.url).searchParams.get("strategyId");
  if (!strategyId) return jsonError("缺少 strategyId");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ plan: null });
    const row = (
      await db.select().from(plans).where(and(eq(plans.strategyId, strategyId), eq(plans.profileId, profileId))).orderBy(desc(plans.createdAt)).limit(1)
    )[0];
    return NextResponse.json({ plan: row ?? null });
  });
}

/** 保存计划与任务(对应 savePlan:plan + tasks 单事务,幂等) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const plan = body.plan as Partial<Plan> | undefined;
  const tasks = (body.tasks ?? []) as Partial<PlanTask>[];
  if (!plan || typeof plan.id !== "string" || typeof plan.strategyId !== "string" || !plan.id || !plan.strategyId || !Array.isArray(tasks)) {
    return jsonError("计划数据不合法");
  }

  if (tasks.some(t => !t || typeof t.id !== "string" || !t.id || t.planId !== plan.id ||
    (t.channel !== undefined && !CHANNELS.includes(t.channel)) ||
    (t.format !== undefined && !CHANNEL_SELECTABLE_FORMATS[t.channel ?? "xiaohongshu"]?.includes(t.format)) ||
    (t.status !== undefined && !Object.hasOwn(TASK_STATUS_LABELS, t.status)))) return jsonError("任务数据或所属计划不合法");
  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("没有活跃档案");
    if ((plan.profileId && plan.profileId !== profileId) || tasks.some(t => t.profileId && t.profileId !== profileId)) return jsonError("工作空间已切换，未保存计划", 409);
    const planRow: {
      id: string;
      strategyId: string;
      profileId: string;
      startDate: string;
      days: number;
      rationale: string | null;
      createdAt: number;
    } = {
      id: plan.id as string,
      strategyId: plan.strategyId as string,
      profileId,
      startDate: plan.startDate ?? "",
      days: plan.days ?? 30,
      rationale: plan.rationale ?? null,
      createdAt: plan.createdAt ?? Date.now(),
    };

    try { await db.transaction(async (tx) => {
      const [owner] = await tx.select().from(strategies).where(and(eq(strategies.id, plan.strategyId!), eq(strategies.profileId, profileId))).limit(1);
      if (!owner) throw new PlanOwnershipError("策略不属于当前工作空间");
      const [existing] = await tx.select().from(plans).where(eq(plans.id, plan.id!)).limit(1);
      if (existing && (existing.profileId !== profileId || existing.strategyId !== plan.strategyId)) throw new PlanOwnershipError("计划归属不一致");
      for (const task of tasks) {
        const [saved] = await tx.select().from(planTasks).where(eq(planTasks.id, task.id!)).limit(1);
        if (saved && (saved.profileId !== profileId || saved.planId !== plan.id)) throw new PlanOwnershipError("任务归属不一致");
      }
      await tx.insert(plans).values(planRow).onConflictDoNothing();
      for (const t of tasks) {
        if (typeof t.id !== "string" || typeof t.planId !== "string") continue;
        const taskRow: {
          id: string;
          planId: string;
          profileId: string;
          date: string;
          channel: PlanTask["channel"];
          format: PlanTask["format"];
          topic: string;
          angle: string | null;
          goal: string;
          status: PlanTask["status"];
          contentId: string | null;
        } = {
          id: t.id,
          planId: t.planId,
          profileId,
          date: t.date ?? "",
          channel: t.channel ?? ("xiaohongshu" as PlanTask["channel"]),
          format: t.format ?? ("note" as PlanTask["format"]),
          topic: t.topic ?? "",
          angle: t.angle ?? null,
          goal: t.goal ?? "",
          status: t.status ?? "todo",
          contentId: t.contentId ?? null,
        };
        await tx.insert(planTasks).values(taskRow).onConflictDoNothing();
      }
    }); } catch (error) {
      if (error instanceof PlanOwnershipError) return jsonError(error.message, 409);
      throw error;
    }
    return NextResponse.json({ ok: true });
  });
}

/** Optimistic, atomic update of existing task briefs; never replaces content or task IDs. */
export async function PATCH(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const body = await readJson(req);
  if (!body || typeof body.planId !== 'string' || typeof body.profileId !== 'string') return jsonError('缺少计划或档案编号');
  let updates;
  try { updates = parsePlanRevisions(body.updates); } catch (error) { return jsonError(error instanceof Error ? error.message : '修改数据无效'); }
  const { planId, profileId } = body;
  return withRequestTenant(req, auth.user.id, async db => {
    if (await activeProfileId(db) !== profileId) return jsonError('档案已切换，请重新读取计划', 409);
    try {
      await db.transaction(async tx => {
        const [strategy] = await tx.select().from(strategies).where(eq(strategies.profileId, profileId)).orderBy(desc(strategies.createdAt)).limit(1);
        const [plan] = strategy ? await tx.select().from(plans).where(and(eq(plans.strategyId, strategy.id), eq(plans.profileId, profileId))).orderBy(desc(plans.createdAt)).limit(1) : [];
        if (!plan || plan.id !== planId) throw new Error('计划已切换，请重新读取；本批未保存');
        // Stable ordering avoids deadlocks between simultaneous batches.
        for (const update of [...updates].sort((a,b) => a.taskId.localeCompare(b.taskId))) {
          const [task] = await tx.select().from(planTasks).where(and(eq(planTasks.id, update.taskId), eq(planTasks.planId, planId), eq(planTasks.profileId, profileId))).for('update');
          if (!task) throw new Error('任务不属于当前计划；本批未保存');
          const jobs = await tx.select().from(publishJobs).where(eq(publishJobs.taskId, task.id));
          const records = await tx.select().from(publishRecords).where(eq(publishRecords.taskId, task.id));
          assertPlanTaskRevisable({ ...task, angle: task.angle ?? undefined, contentId: task.contentId ?? undefined }, update, jobs.some(j => j.status !== 'cancelled') || records.length > 0);
          await tx.update(planTasks).set(update.changes).where(eq(planTasks.id, task.id));
        }
      });
    } catch (error) { return jsonError(error instanceof Error ? error.message : '计划更新失败，本批未保存', 409); }
    return NextResponse.json({ ok: true, updated: updates.length });
  });
}
