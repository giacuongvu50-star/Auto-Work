import { readableCompliance } from "@gravity/core";
import { contentRevision } from "@/lib/db/contentRevision";
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { contents } from "@/lib/db/tenantSchema";
import { normalizeVariants, readableVariants, type ContentVariant } from "@gravity/core";

export const runtime = "nodejs";

type Params = { params: Promise<{ contentId: string }> };

/** 单条内容(对应 getContent) */
export async function GET(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { contentId } = await params;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ content: null });
    const row = (await db.select().from(contents).where(and(eq(contents.id, contentId), eq(contents.profileId, profileId))).limit(1))[0];
    return NextResponse.json({ content: row ? { ...row, variants: readableVariants(row.variants), compliance: readableCompliance(row.compliance), revision: contentRevision(row) } : null });
  });
}

/** 更新内容(审核中心编辑区保存:variants 可改) */
export async function PATCH(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { contentId } = await params;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const variants = normalizeVariants(body.variants);
  if (!variants.ok) return jsonError(variants.reason);

  return withRequestTenant(req, auth.user.id, async (db) => {
    const patch: { variants: ContentVariant[]; usedAssetIds?: string[] } = { variants: variants.value };
    if (body.usedAssetIds !== undefined) {
      if (!Array.isArray(body.usedAssetIds) || body.usedAssetIds.some((id) => typeof id !== "string"))
        return jsonError("usedAssetIds 须为字符串数组");
      patch.usedAssetIds = body.usedAssetIds as string[];
    }
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("内容不存在", 404);
    return db.transaction(async tx => {
      const condition = and(eq(contents.id, contentId), eq(contents.profileId, profileId));
      const [current] = await tx.select().from(contents).where(condition).for("update");
      if (!current) return jsonError("内容不存在或已被新一轮生成取代", 404);
      if (body.expectedRevision !== undefined && body.expectedRevision !== contentRevision(current)) {
        return jsonError("内容已在其他位置更新，当前修改尚未保存。请保留修改并载入最新版本后比较。", 409);
      }
      if (req.headers.get("x-gravity-workspace") === "session-v1" && typeof body.expectedRevision !== "string") {
        return jsonError("缺少内容版本，请刷新后再保存", 428);
      }
      const [updated] = await tx.update(contents).set(patch).where(condition).returning();
      return NextResponse.json({ ok: true, revision: contentRevision(updated) });
    });
  });
}

/** 硬删一条 AI 生成内容(AssetLibrary 删除按钮用,UI 文案"删了不会找回")。
 *  跨档案保护:同 PATCH /accounts/:id / DELETE /plans/:id/tasks,
 *  不在当前档案 → 404(不向调用方泄露"这个 id 确实存在,只是不属于你")。
 *  注:plan_tasks.content_id 删后留悬空引用,UI 读前应校验;任务看板展示时若
 *  contentId 查不到内容,fallback 到「内容已删除,可重跑任务重新生成」。
 *  ⚠️ 不一致:同文件 GET/PATCH 不按 profile 过滤(原设计) — 本笔仅给 DELETE 加,
 *  GET/PATCH 留给后续 PR 统一加,避免本笔 scope 爆。 */
export async function DELETE(_req: Request, { params }: Params) {
  const auth = await requireAuth(_req);
  if ("response" in auth) return auth.response;
  const { contentId } = await params;

  return withRequestTenant(_req, auth.user.id, async (db) => {
    const row = (
      await db
        .select({ profileId: contents.profileId })
        .from(contents)
        .where(eq(contents.id, contentId))
        .limit(1)
    )[0];
    if (!row) return jsonError("内容不存在", 404);

    const activeId = await activeProfileId(db);
    if (row.profileId !== activeId) return jsonError("内容不存在", 404);

    await db.delete(contents).where(eq(contents.id, contentId));
    return NextResponse.json({ ok: true });
  });
}
