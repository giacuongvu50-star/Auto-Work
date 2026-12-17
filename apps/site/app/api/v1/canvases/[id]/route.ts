import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { workflowCanvases } from "@/lib/db/tenantSchema";
import { withRequestTenant } from "@/lib/db/workspaceContext";
import type {
  CanvasDetail,
  CanvasEdgeRecord,
  CanvasNodeRecord,
  CanvasRunState,
  CanvasViewport,
} from "@gravity/core";

export const runtime = "nodejs";

function toDetail(row: typeof workflowCanvases.$inferSelect): CanvasDetail {
  return {
    id: row.id,
    profileId: row.profileId,
    taskId: row.taskId ?? null,
    name: row.name,
    isTemplate: Boolean(row.isTemplate),
    nodes: Array.isArray(row.nodesJson) ? row.nodesJson : [],
    edges: Array.isArray(row.edgesJson) ? row.edgesJson : [],
    viewport: row.viewportJson ?? null,
    runState: row.runStateJson ?? null,
    finalAssetId: row.finalAssetId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 读取单张画布详情 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const { id } = await ctx.params;
  if (!id || id.length > 200) return jsonError("画布 ID 无效");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("画布不存在", 404);

    const [row] = await db
      .select()
      .from(workflowCanvases)
      .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)));
    if (!row) return jsonError("画布不存在", 404);

    return NextResponse.json({ canvas: toDetail(row) });
  });
}

/** 更新画布（名称、节点、连线、视口、运行态、最终成片资产 ID） */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const { id } = await ctx.params;
  if (!id || id.length > 200) return jsonError("画布 ID 无效");

  const body = await readJson(req);
  if (!body || typeof body !== "object") return jsonError("请求体须为 JSON");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("画布不存在", 404);

    const [existing] = await db
      .select()
      .from(workflowCanvases)
      .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)));
    if (!existing) return jsonError("画布不存在", 404);

    const patch: Partial<typeof workflowCanvases.$inferInsert> = {
      updatedAt: Date.now(),
    };
    if (typeof body.name === "string" && body.name.trim()) {
      patch.name = body.name.trim().slice(0, 120);
    }
    if (Array.isArray(body.nodes)) {
      patch.nodesJson = body.nodes as CanvasNodeRecord[];
    }
    if (Array.isArray(body.edges)) {
      patch.edgesJson = body.edges as CanvasEdgeRecord[];
    }
    if (body.viewport !== undefined) {
      patch.viewportJson =
        body.viewport && typeof body.viewport === "object"
          ? (body.viewport as CanvasViewport)
          : null;
    }
    if (body.runState !== undefined) {
      patch.runStateJson =
        body.runState && typeof body.runState === "object"
          ? (body.runState as CanvasRunState)
          : null;
    }
    if (body.finalAssetId !== undefined) {
      patch.finalAssetId = typeof body.finalAssetId === "string" ? body.finalAssetId : null;
    }

    await db
      .update(workflowCanvases)
      .set(patch)
      .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)));

    const [updated] = await db
      .select()
      .from(workflowCanvases)
      .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)));

    return NextResponse.json({ canvas: toDetail(updated) });
  });
}

/** 删除画布 */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const { id } = await ctx.params;
  if (!id || id.length > 200) return jsonError("画布 ID 无效");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("画布不存在", 404);

    await db
      .delete(workflowCanvases)
      .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)));

    return NextResponse.json({ ok: true });
  });
}
