import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { planTasks, publishJobs, publishRecords } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

/**
 * 用户在平台删除作品后显式确认。**两种意图**(docs/41 §2.3):
 *
 * - 缺省 = 「删了稍后重发」:记录标已删除,任务退回 `ready`(可以再发);
 * - `retireTask: true` = 「这篇不要了」:任务标 `skipped`,**并取消该任务还排着的 `queued` 任务**
 *   —— 只删记录的话任务还活着,审核中心/自动发布还能再把它发出去,而用户说的正是「不要了」。
 *
 * 只标记记录,不删除指标。*/
export async function POST(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const body = await readJson(req);
  if (body?.confirmed !== true) return jsonError("请先确认已在平台删除原作品", 400);
  const retireTask = body?.retireTask === true;
  const { id } = await params;
  return withRequestTenant(req, auth.user.id, async db => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("请先选择档案", 409);
    return db.transaction(async tx => {
      const [record] = await tx.select().from(publishRecords).where(and(eq(publishRecords.id, id), eq(publishRecords.profileId, profileId))).for("update");
      if (!record) return jsonError("发布记录不存在", 404);
      // **不按渠道设限**(2026-09-23 去掉)。原先这里是「当前只支持小红书作品重发」,
      // 理由是这条流当初只为小红书设计过 —— 但它本身是**用户断言**:前端一个
      // 「我已在<平台>删除」的勾选,服务端从头到尾不核对平台。
      //
      // 那道闸门的实际后果:知乎的记录**永远清不掉**。桌面端的链接检查对知乎恒为
      // 「无法确认」(HEAD 403,不在 404/410 之列),UI 因此不给删除按钮;就算给了,
      // 这里也 409。而记录不清,任务就永远停在「已发布」,重发又被「仍有关联的有效作品」
      // 拦着 —— 用户在平台上删了文章,Gravity 里却出不来。
      //
      // 平台侧能不能**自动**确认删除是另一件事(见 docs/39 §8 的后续项),不该由这一行决定。
      if (record.deletedAt !== null) return NextResponse.json({ record });
      if (record.source === "external") {
        const [updated] = await tx.update(publishRecords).set({ deletedAt: Date.now(), deletionConfirmedBy: "user" }).where(eq(publishRecords.id, id)).returning();
        return NextResponse.json({ record: updated });
      }
      const [task] = await tx.select().from(planTasks).where(and(eq(planTasks.id, record.taskId), eq(planTasks.profileId, profileId))).for("update");
      if (!task) return jsonError("对应的日历任务不存在", 409);
      const now = Date.now();
      const [updated] = await tx.update(publishRecords).set({ deletedAt: now, deletionConfirmedBy: "user" }).where(eq(publishRecords.id, id)).returning();
      const [otherActive] = await tx.select({ id: publishRecords.id }).from(publishRecords).where(and(eq(publishRecords.taskId, record.taskId), eq(publishRecords.profileId, profileId), isNull(publishRecords.deletedAt))).limit(1);
      if (retireTask) {
        await tx.update(planTasks).set({ status: "skipped" }).where(eq(planTasks.id, task.id));
        // **还排着队的发布任务要一并取消** —— 不然「不要了」之后它还会被自动发出去。
        // 放在同一个事务里:分两步做的话,第二步失败就留下「任务跳过了、排队任务还在」的中间态。
        const queued = await tx.select({ id: publishJobs.id }).from(publishJobs)
          .where(and(eq(publishJobs.taskId, task.id), eq(publishJobs.profileId, profileId), eq(publishJobs.status, "queued")));
        for (const job of queued) {
          await tx.update(publishJobs).set({ status: "failed_abandoned", finishedAt: now, lastError: "任务已标记为「不要了」，这条排队发布已取消" }).where(eq(publishJobs.id, job.id));
        }
      } else if (!otherActive && task.status === "published") {
        await tx.update(planTasks).set({ status: "ready" }).where(eq(planTasks.id, task.id));
      }
      return NextResponse.json({ record: updated, ...(retireTask ? { retired: true } : {}) });
    });
  });
}
