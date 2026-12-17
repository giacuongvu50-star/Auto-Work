import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { workflowCanvases } from "@/lib/db/tenantSchema";
import { withRequestTenant } from "@/lib/db/workspaceContext";
import {
  buildCanvasDetail,
  buildCanvasSummary,
  stripNodesForTemplate,
  type CanvasDetail,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type CanvasRunState,
  type CanvasSummary,
  type CanvasViewport,
} from "@gravity/core";

export const runtime = "nodejs";

function toSummary(row: typeof workflowCanvases.$inferSelect): CanvasSummary {
  return buildCanvasSummary(row);
}

function toDetail(row: typeof workflowCanvases.$inferSelect): CanvasDetail {
  return buildCanvasDetail(row);
}

/** 画布列表（按活跃档案隔离；支持 ?taskId=... & ?templatesOnly=1） */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const url = new URL(req.url);
  const taskId = url.searchParams.get("taskId")?.trim() || null;
  const templatesOnly = url.searchParams.get("templatesOnly") === "1";

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ canvases: [] });

    const conditions = [
      eq(workflowCanvases.profileId, profileId),
      eq(workflowCanvases.isTemplate, templatesOnly),
    ];
    if (taskId && !templatesOnly) {
      conditions.push(eq(workflowCanvases.taskId, taskId));
    }

    const rows = await db
      .select()
      .from(workflowCanvases)
      .where(and(...conditions))
      .orderBy(desc(workflowCanvases.updatedAt));

    return NextResponse.json({ canvases: rows.map(toSummary) });
  });
}

/** 新建画布或工作流模板 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body || typeof body !== "object") return jsonError("请求体须为 JSON");

  const isTemplate = body.isTemplate === true;
  const taskId = !isTemplate && typeof body.taskId === "string" && body.taskId.trim() ? body.taskId.trim() : null;
  const name =
    typeof body.name === "string" && body.name.trim()
      ? body.name.trim().slice(0, 120)
      : isTemplate
        ? "工作流模板"
        : taskId
          ? "任务创作画布"
          : "自由创作画布";

  const rawNodes: CanvasNodeRecord[] = Array.isArray(body.nodes) ? (body.nodes as CanvasNodeRecord[]) : [];
  const rawEdges: CanvasEdgeRecord[] = Array.isArray(body.edges) ? (body.edges as CanvasEdgeRecord[]) : [];
  const viewport: CanvasViewport | null =
    body.viewport && typeof body.viewport === "object" ? (body.viewport as CanvasViewport) : null;
  const runState: CanvasRunState | null =
    body.runState && typeof body.runState === "object" ? (body.runState as CanvasRunState) : null;
  const finalAssetId = typeof body.finalAssetId === "string" ? body.finalAssetId : null;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("没有活跃档案，无法创建画布");

    const now = Date.now();
    const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : randomUUID();
    const record: typeof workflowCanvases.$inferInsert = {
      id,
      profileId,
      taskId,
      name,
      isTemplate,
      nodesJson: isTemplate ? stripNodesForTemplate(rawNodes) : rawNodes,
      edgesJson: rawEdges,
      viewportJson: viewport,
      runStateJson: runState,
      finalAssetId,
      createdAt: now,
      updatedAt: now,
    };

    await db.insert(workflowCanvases).values(record);
    const [saved] = await db
      .select()
      .from(workflowCanvases)
      .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)));

    return NextResponse.json({ canvas: toDetail(saved) }, { status: 201 });
  });
}
