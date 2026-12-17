import { readableCompliance } from "@gravity/core";
import { normalizeVariants, readableVariants, CHANNELS, FORMAT_LABELS } from "@gravity/core";
import { contentRevision } from "@/lib/db/contentRevision";
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { contents } from "@/lib/db/tenantSchema";
import type { Channel, ContentFormat, ContentVariant, ComplianceReport, GeneratedContent } from "@gravity/core";

export const runtime = "nodejs";

/** 内容列表(对应 listContents,按活跃档案隔离;可 ?taskId= 过滤) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const taskId = new URL(req.url).searchParams.get("taskId");
  const params = new URL(req.url).searchParams;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ contents: [], ...(params.has("limit") ? {total:0,nextCursor:null} : {}) });
    if (params.has("limit")) {
      const limit = Number(params.get("limit")), query = params.get("query")?.trim() ?? "";
      if (!Number.isInteger(limit) || limit < 1 || limit > 200 || query.length > 200) return jsonError("分页或搜索参数无效");
      const conditions = [eq(contents.profileId, profileId)];
      if (taskId) conditions.push(eq(contents.taskId, taskId));
      if (query) conditions.push(sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${contents.variants}) AS v WHERE strpos(lower(concat_ws(' ', v->>'title', v->>'body', (v->'hashtags')::text)),lower(${query})) > 0)`);
      const [count] = await db.select({ total: sql<number>`count(*)::integer` }).from(contents).where(and(...conditions));
      if (params.has("cursor")) {
        try {
          const cursor = JSON.parse(Buffer.from(params.get("cursor")!, "base64url").toString());
          if (!Number.isSafeInteger(cursor.time) || typeof cursor.id !== "string" || cursor.id.length > 200) throw Error();
          conditions.push(or(lt(contents.createdAt, cursor.time), and(eq(contents.createdAt, cursor.time), lt(contents.id, cursor.id)))!);
        } catch { return jsonError("分页位置无效"); }
      }
      const rows = await db.select().from(contents).where(and(...conditions)).orderBy(desc(contents.createdAt), desc(contents.id)).limit(limit + 1);
      const page = rows.slice(0, limit), last = page.at(-1);
      return NextResponse.json({ contents: page.map(row => ({ ...row, variants: readableVariants(row.variants), compliance: readableCompliance(row.compliance), revision: contentRevision(row) })), total: count.total,
        nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify({ time: last.createdAt, id: last.id })).toString("base64url") : null });
    }
    const rows = taskId
      ? await db
          .select()
          .from(contents)
          .where(and(eq(contents.taskId, taskId), eq(contents.profileId, profileId)))
          .orderBy(desc(contents.createdAt))
      : await db.select().from(contents).where(eq(contents.profileId, profileId)).orderBy(desc(contents.createdAt));
    return NextResponse.json({ contents: rows.map(row => ({ ...row, variants: readableVariants(row.variants), compliance: readableCompliance(row.compliance), revision: contentRevision(row) })) });
  });
}

/** 保存生成内容(对应 saveContent,幂等) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const c = body.content as Partial<GeneratedContent> | undefined;
  if (!c || typeof c !== "object" || Array.isArray(c) || typeof c.id !== "string" || !c.id.trim() || c.id.length > 200) return jsonError("内容数据不合法");

  const variants = normalizeVariants(c.variants === undefined ? [] : c.variants, true);
  if (!variants.ok) return jsonError(variants.reason);
  if (c.channel !== undefined && !CHANNELS.includes(c.channel)) return jsonError("内容渠道无效");
  if (c.format !== undefined && (typeof c.format !== "string" || !Object.hasOwn(FORMAT_LABELS, c.format))) return jsonError("内容格式无效");
  if (c.taskId != null && (typeof c.taskId !== "string" || !c.taskId.trim() || c.taskId.length > 200)) return jsonError("任务编号无效");
  if (c.usedAssetIds !== undefined && (!Array.isArray(c.usedAssetIds) || c.usedAssetIds.some(id => typeof id !== "string"))) return jsonError("usedAssetIds 须为字符串数组");
  if (c.createdAt !== undefined && (!Number.isSafeInteger(c.createdAt) || c.createdAt < 0)) return jsonError("创建时间无效");
  if (c.compliance != null && !readableCompliance(c.compliance)) return jsonError("合规报告格式无效");
  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("没有活跃档案");
    const contentRow: {
      id: string;
      taskId: string | null;
      profileId: string;
      channel: Channel;
      format: ContentFormat;
      variants: ContentVariant[];
      usedAssetIds: string[];
      compliance: ComplianceReport | null;
      createdAt: number;
    } = {
      id: c.id as string,
      taskId: c.taskId ?? null,
      profileId,
      channel: (c.channel ?? "xiaohongshu") as Channel,
      format: (c.format ?? "note") as ContentFormat,
      variants: variants.value,
      usedAssetIds: c.usedAssetIds ?? [],
      compliance: readableCompliance(c.compliance),
      createdAt: c.createdAt ?? Date.now(),
    };
    await db.insert(contents).values(contentRow).onConflictDoNothing();
    return NextResponse.json({ ok: true });
  });
}
