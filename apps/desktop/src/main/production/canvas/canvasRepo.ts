import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { app } from 'electron';
import { and, desc, eq } from 'drizzle-orm';
import { assets, workflowCanvases } from '@gravity/core/db';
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
} from '@gravity/core';
import { apiMode, apiV1 } from '../../apiClient';
import { cleanupCanvasDiskDirectory } from '../../localStorageCleanup';
import { getActiveProfileId } from '../../repo';
import { getDb } from '../../storage';

export interface CreateCanvasRepoInput {
  id?: string;
  taskId?: string | null;
  name?: string;
  isTemplate?: boolean;
  nodes?: CanvasNodeRecord[];
  edges?: CanvasEdgeRecord[];
  viewport?: CanvasViewport | null;
  runState?: CanvasRunState | null;
  finalAssetId?: string | null;
}

export interface UpdateCanvasRepoPatch {
  name?: string;
  taskId?: string | null;
  nodes?: CanvasNodeRecord[];
  edges?: CanvasEdgeRecord[];
  viewport?: CanvasViewport | null;
  runState?: CanvasRunState | null;
  finalAssetId?: string | null;
}

function rowToSummary(row: typeof workflowCanvases.$inferSelect): CanvasSummary {
  return buildCanvasSummary(row);
}

function rowToDetail(row: typeof workflowCanvases.$inferSelect): CanvasDetail {
  return buildCanvasDetail(row);
}

async function resolveProfileId(): Promise<string> {
  const pid = await getActiveProfileId();
  return pid || 'default';
}

export async function listCanvasesRepo(opts?: {
  taskId?: string;
  templatesOnly?: boolean;
}): Promise<CanvasSummary[]> {
  if (apiMode()) {
    try {
      const res = await apiV1.listCanvases(opts);
      return res.canvases;
    } catch {
      // 服务端尚未升级到带 /canvases 路由时平滑回退本地 SQLite
    }
  }
  const db = getDb();
  const profileId = await resolveProfileId();
  const isTemplate = Boolean(opts?.templatesOnly);
  const conds = [
    eq(workflowCanvases.profileId, profileId),
    eq(workflowCanvases.isTemplate, isTemplate),
  ];
  if (opts?.taskId && !isTemplate) {
    conds.push(eq(workflowCanvases.taskId, opts.taskId));
  }
  const rows = db
    .select()
    .from(workflowCanvases)
    .where(and(...conds))
    .orderBy(desc(workflowCanvases.updatedAt))
    .all();
  return rows.map(rowToSummary);
}

export async function getCanvasRepo(id: string): Promise<CanvasDetail | null> {
  if (apiMode()) {
    try {
      const res = await apiV1.getCanvas(id);
      return res.canvas;
    } catch {
      // Fallback to local SQLite
    }
  }
  const db = getDb();
  const profileId = await resolveProfileId();
  const row = db
    .select()
    .from(workflowCanvases)
    .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)))
    .get();
  return row ? rowToDetail(row) : null;
}

export async function createCanvasRepo(input: CreateCanvasRepoInput = {}): Promise<CanvasDetail> {
  const isTemplate = Boolean(input.isTemplate);
  const nodes = isTemplate ? stripNodesForTemplate(input.nodes ?? []) : (input.nodes ?? []);
  const edges = input.edges ?? [];
  const name =
    input.name?.trim() ||
    (isTemplate ? '工作流模板' : input.taskId ? '任务创作画布' : '自由创作画布');

  if (apiMode()) {
    try {
      const res = await apiV1.createCanvas({
        id: input.id,
        taskId: isTemplate ? null : (input.taskId ?? null),
        name,
        isTemplate,
        nodes,
        edges,
        viewport: input.viewport ?? null,
        runState: input.runState ?? null,
        finalAssetId: input.finalAssetId ?? null,
      });
      return res.canvas;
    } catch {
      // Fallback to local SQLite
    }
  }

  const db = getDb();
  const profileId = await resolveProfileId();
  const now = Date.now();
  const id = input.id || randomUUID();
  const record: typeof workflowCanvases.$inferInsert = {
    id,
    profileId,
    taskId: isTemplate ? null : (input.taskId ?? null),
    name,
    isTemplate,
    nodesJson: nodes,
    edgesJson: edges,
    viewportJson: input.viewport ?? null,
    runStateJson: input.runState ?? null,
    finalAssetId: input.finalAssetId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  db.insert(workflowCanvases).values(record).run();
  const saved = db.select().from(workflowCanvases).where(eq(workflowCanvases.id, id)).get();
  if (!saved) throw new Error('画布保存失败');
  return rowToDetail(saved);
}

export async function updateCanvasRepo(
  id: string,
  patch: UpdateCanvasRepoPatch
): Promise<CanvasDetail> {
  if (apiMode()) {
    try {
      const res = await apiV1.updateCanvas(id, patch as Record<string, unknown>);
      return res.canvas;
    } catch {
      // Fallback to local SQLite
    }
  }

  const db = getDb();
  const profileId = await resolveProfileId();
  const existing = db
    .select()
    .from(workflowCanvases)
    .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)))
    .get();
  if (!existing) throw new Error('画布不存在');

  const updates: Partial<typeof workflowCanvases.$inferInsert> = {
    updatedAt: Date.now(),
  };
  if (patch.name !== undefined) updates.name = patch.name.trim() || existing.name;
  if (patch.taskId !== undefined) updates.taskId = patch.taskId;
  if (patch.nodes !== undefined) updates.nodesJson = patch.nodes;
  if (patch.edges !== undefined) updates.edgesJson = patch.edges;
  if (patch.viewport !== undefined) updates.viewportJson = patch.viewport;
  if (patch.runState !== undefined) updates.runStateJson = patch.runState;
  if (patch.finalAssetId !== undefined) updates.finalAssetId = patch.finalAssetId;

  db.update(workflowCanvases)
    .set(updates)
    .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)))
    .run();

  const updated = db
    .select()
    .from(workflowCanvases)
    .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)))
    .get();
  if (!updated) throw new Error('画布更新失败');
  return rowToDetail(updated);
}

export async function duplicateCanvasRepo(id: string): Promise<CanvasDetail> {
  const src = await getCanvasRepo(id);
  if (!src) throw new Error('原画布不存在');
  return createCanvasRepo({
    taskId: src.taskId,
    name: `${src.name} 副本`,
    isTemplate: src.isTemplate,
    nodes: structuredClone(src.nodes),
    edges: structuredClone(src.edges),
    viewport: src.viewport ? { ...src.viewport } : null,
  });
}

export async function saveCanvasAsTemplateRepo(
  id: string,
  name?: string
): Promise<CanvasDetail> {
  const src = await getCanvasRepo(id);
  if (!src) throw new Error('原画布不存在');
  return createCanvasRepo({
    name: name?.trim() || `${src.name} 模板`,
    isTemplate: true,
    nodes: stripNodesForTemplate(structuredClone(src.nodes)),
    edges: structuredClone(src.edges),
    viewport: src.viewport ? { ...src.viewport } : null,
  });
}

export async function instantiateCanvasFromTemplateRepo(
  templateId: string,
  opts?: { taskId?: string | null; name?: string }
): Promise<CanvasDetail> {
  const tpl = await getCanvasRepo(templateId);
  if (!tpl || !tpl.isTemplate) throw new Error('工作流模板不存在');
  return createCanvasRepo({
    taskId: opts?.taskId ?? null,
    name: opts?.name?.trim() || `${tpl.name} · 新建`,
    isTemplate: false,
    nodes: structuredClone(tpl.nodes),
    edges: structuredClone(tpl.edges),
    viewport: tpl.viewport ? { ...tpl.viewport } : null,
  });
}

function collectProtectedAssetPaths(): string[] {
  const out: string[] = [];
  try {
    const db = getDb();
    const rows = db.select({ filePath: assets.filePath, tags: assets.tags }).from(assets).all();
    for (const row of rows) {
      if (row.filePath) out.push(row.filePath);
      if (Array.isArray(row.tags)) {
        for (const tag of row.tags) {
          if (typeof tag === 'string' && tag.startsWith('poster:')) {
            out.push(tag.slice('poster:'.length));
          }
        }
      }
    }
  } catch {
    // 非本地 DB 或测试环境下忽略
  }
  return out;
}

export async function deleteCanvasRepo(id: string): Promise<void> {
  const profileId = await resolveProfileId();
  let deletedViaApi = false;
  if (apiMode()) {
    try {
      await apiV1.deleteCanvas(id);
      deletedViaApi = true;
    } catch {
      // Fallback to local SQLite
    }
  }
  if (!deletedViaApi) {
    const db = getDb();
    db.delete(workflowCanvases)
      .where(and(eq(workflowCanvases.id, id), eq(workflowCanvases.profileId, profileId)))
      .run();
  }
  // 级联清理该画布的孤立磁盘缓存（保留已被素材库/审核中心引用的成片与封面）
  try {
    const userData = app?.getPath?.('userData');
    if (userData) {
      const assetsRoot = join(userData, 'assets');
      const protectedPaths = collectProtectedAssetPaths();
      await cleanupCanvasDiskDirectory({ assetsRoot, profileId, canvasId: id, protectedPaths });
      if (profileId !== 'default') {
        await cleanupCanvasDiskDirectory({ assetsRoot, profileId: 'default', canvasId: id, protectedPaths });
      }
    }
  } catch {
    // 磁盘清理失败不影响画布删除主流程
  }
}
