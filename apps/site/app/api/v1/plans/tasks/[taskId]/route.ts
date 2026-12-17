import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { contents, planTasks } from "@/lib/db/tenantSchema";
import { activeProfileId } from "@/lib/db/activeProfile";
import { bodyWithoutMaterialSlots, TASK_STATUS_LABELS, type ContentVariant, type TaskStatus } from "@gravity/core";

export const runtime = "nodejs";

type Params = { params: Promise<{ taskId: string }> };

/** 单条任务(对应 getPlanTask) */
export async function GET(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { taskId } = await params;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ task: null });
    const row = (await db.select().from(planTasks).where(and(eq(planTasks.id, taskId), eq(planTasks.profileId, profileId))).limit(1))[0];
    return NextResponse.json({ task: row ?? null });
  });
}

/**
 * 更新任务状态(对应 setTaskStatus;可顺带写 contentId)。
 *
 * 另有一个定向修复:`{repair:"zhihu-answer-to-article"}`。知乎默认形态在
 * 2026-09-22 已改为长文,但旧计划里仍可能有 `answer` 任务;它们没有目标问题,
 * 插件只能发文章。修复只允许 **知乎 answer → article**,同时把关联内容改成
 * 长文并去掉正文里的素材占位 —— 否则任务改了、内容仍是 answer/带占位,发布
 * 阶段照样过不去。
 */
export async function PATCH(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { taskId } = await params;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const repair = body.repair === "zhihu-answer-to-article";
  const status = typeof body.status === "string" ? (body.status as TaskStatus) : null;
  if (!repair) {
    if (!status) return jsonError("缺少 status");
    if (!Object.hasOwn(TASK_STATUS_LABELS, status)) return jsonError("任务状态不合法");
    if (body.contentId !== undefined && (typeof body.contentId !== "string" || !body.contentId)) return jsonError("内容编号不合法");
  }

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("任务不存在", 404);
    const scope = and(eq(planTasks.id, taskId), eq(planTasks.profileId, profileId));

    if (repair) {
      return db.transaction(async tx => {
        const [task] = await tx.select().from(planTasks).where(scope).limit(1).for("update");
        if (!task) return jsonError("任务不存在", 404);
        if (task.channel !== "zhihu" || task.format !== "answer") return jsonError("只有知乎问答任务可以改为长文", 409);
        if (["published", "skipped", "generating"].includes(task.status)) return jsonError("当前任务状态不能改为长文", 409);
        if (task.contentId) {
          const [content] = await tx.select().from(contents).where(and(
            eq(contents.id, task.contentId),
            eq(contents.profileId, profileId),
            eq(contents.taskId, task.id),
          )).limit(1).for("update");
          if (content) {
            const variants = (content.variants as ContentVariant[]).map(variant => {
              const { materialImages: _removed, ...rest } = variant;
              return { ...rest, body: bodyWithoutMaterialSlots(rest.body) };
            });
            await tx.update(contents).set({ format: "article", variants }).where(and(
              eq(contents.id, content.id),
              eq(contents.profileId, profileId),
            ));
          }
        }
        await tx.update(planTasks).set({ format: "article" }).where(scope);
        return NextResponse.json({ ok: true, contentId: task.contentId ?? null });
      });
    }

    const [task] = await db.select().from(planTasks).where(scope).limit(1);
    if (!task) return jsonError("任务不存在", 404);
    const patch: { status: TaskStatus; contentId?: string } = { status: status! };
    if (typeof body.contentId === "string") {
      const [content] = await db.select().from(contents).where(and(eq(contents.id, body.contentId), eq(contents.profileId, profileId))).limit(1);
      if (!content || content.taskId !== taskId || content.channel !== task.channel) return jsonError("内容不属于该任务", 409);
      patch.contentId = body.contentId;
    }
    const updated = await db.update(planTasks).set(patch).where(scope).returning({ id: planTasks.id });
    if (!updated.length) return jsonError("任务不存在", 404);
    return NextResponse.json({ ok: true });
  });
}
