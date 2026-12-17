import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { planTasks, plans } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 某计划的任务列表(对应 listPlanTasks) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const planId = new URL(req.url).searchParams.get("planId");
  if (!planId) return jsonError("缺少 planId");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ tasks: [] });
    const tasks = await db.select().from(planTasks).where(and(eq(planTasks.planId, planId), eq(planTasks.profileId, profileId))).orderBy(asc(planTasks.date));
    return NextResponse.json({ tasks });
  });
}

/** 评审 §3 段"清理任务":清空某计划的所有任务(plan 保留,可重生成)。
 *  跨档案保护:先查 plan.profileId 校验属于当前活跃档案,不在则返 404
 *  (不向调用方泄露"这个 id 确实存在,只是不属于你")。
 *  返 ok + 删除行数(0 也算成功,允许清空已经是空的 plan)。 */
export async function DELETE(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const planId = new URL(req.url).searchParams.get("planId");
  if (!planId) return jsonError("缺少 planId");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const planRow = (
      await db
        .select({ profileId: plans.profileId })
        .from(plans)
        .where(eq(plans.id, planId))
        .limit(1)
    )[0];
    if (!planRow) return jsonError("计划不存在", 404);

    const activeId = await activeProfileId(db);
    if (planRow.profileId !== activeId) return jsonError("计划不存在", 404);

    const deleted = await db
      .delete(planTasks)
      .where(eq(planTasks.planId, planId))
      .returning({ id: planTasks.id });
    return NextResponse.json({ ok: true, deleted: deleted.length });
  });
}
