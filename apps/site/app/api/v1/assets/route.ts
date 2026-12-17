import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, desc, eq, isNotNull, isNull, or, lt, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { assets } from "@/lib/db/tenantSchema";
import { normalizeAsset, readableAsset } from "@gravity/core";

export const runtime = "nodejs";

/** 素材列表(对应 listAssets;?kind=real|generated & ?trash=1;按活跃档案隔离,含共享素材) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const url = new URL(req.url);
  const kind = url.searchParams.get("kind");
  const trash = url.searchParams.get("trash") === "1";
  const paged = url.searchParams.has("limit");
  const limit = Number(url.searchParams.get("limit") ?? 60);
  if (paged && (!Number.isInteger(limit) || limit < 1 || limit > 200)) return jsonError("每页数量须为 1 至 200");
  const search = url.searchParams.get("query")?.trim() ?? "";
  if (search.length > 200) return jsonError("搜索词过长");
  let cursor: { time: number; id: string } | null = null;
  if (url.searchParams.has("cursor")) {
    try {
      cursor = JSON.parse(Buffer.from(url.searchParams.get("cursor")!, "base64url").toString());
      if (!cursor || !Number.isSafeInteger(cursor.time) || typeof cursor.id !== "string" || cursor.id.length > 200) throw Error();
    } catch { return jsonError("分页位置无效"); }
  }

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ assets: [], ...(paged ? {total:0,nextCursor:null} : {}) });

    const conditions = [
      or(eq(assets.profileId, profileId), isNull(assets.profileId)),
      trash ? isNotNull(assets.deletedAt) : isNull(assets.deletedAt),
    ];
    if (kind === "real" || kind === "generated") conditions.push(eq(assets.kind, kind));

    if (search) conditions.push(sql`strpos(lower(concat_ws(' ', ${assets.title}, ${assets.body}, ${assets.tags}::text)), lower(${search})) > 0`);
    const type = url.searchParams.get("type");
    if (type === "image") conditions.push(or(eq(assets.type, "image"), eq(assets.type, "screenshot")));
    if (type === "video") conditions.push(eq(assets.type, "video"));
    if (type === "document") conditions.push(sql`${assets.type} NOT IN ('image','screenshot','video')`);
    if (paged) {
      const [count] = await db.select({ total: sql<number>`count(*)::integer` }).from(assets).where(and(...conditions));
      if (cursor) conditions.push(or(lt(assets.createdAt, cursor.time), and(eq(assets.createdAt, cursor.time), lt(assets.id, cursor.id))));
      const rows = await db.select().from(assets).where(and(...conditions)).orderBy(desc(assets.createdAt), desc(assets.id)).limit(limit + 1);
      const page = rows.slice(0, limit), last = page.at(-1);
      const nextCursor = rows.length > limit && last ? Buffer.from(JSON.stringify({ time: last.createdAt, id: last.id })).toString("base64url") : null;
      return NextResponse.json({ assets: page.map(readableAsset), nextCursor, total: count.total });
    }

    const rows = await db.select().from(assets).where(and(...conditions)).orderBy(desc(assets.createdAt));
    return NextResponse.json({ assets: rows.map(readableAsset) });
  });
}

/** 新增素材元数据(对应 addAsset;body.shared=1 落共享 profile_id=null;文件本体留客户端本地) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const parsed = normalizeAsset(body.asset);
  if (!parsed.ok) return jsonError(parsed.reason);
  const a = parsed.value;
  if (body.shared !== undefined && typeof body.shared !== "boolean") return jsonError("共享选项无效");

  return withRequestTenant(req, auth.user.id, async (db) => {
    // 显式 shared=true 允许 profile_id=null(共享素材);否则必须有活跃档案
    // (ORANGE #5):旧逻辑两个分支都返回 null,无活跃档案时上传的素材被标成共享且永远清不掉
    const isShared = body.shared === true;
    const profileId = isShared ? null : await activeProfileId(db);
    if (!isShared && !profileId) {
      return jsonError("没有活跃档案;无法新增素材(客户端应在 DELETE /profiles 进入建档流程前停上加素材)");
    }
    const assetRow = {
      id: a.id, kind: a.kind, type: a.type, title: a.title,
      body: a.body ?? null, filePath: a.filePath ?? null, channel: a.channel ?? null,
      tags: a.tags, taskId: a.taskId ?? null, profileId, createdAt: a.createdAt,
      source: a.source ?? "user", sourceMeta: a.sourceMeta ?? null,
    };
    const inserted = await db.insert(assets).values(assetRow).onConflictDoNothing().returning({id:assets.id});
    if (inserted.length) return NextResponse.json({ ok: true, inserted: true });
    const [existing] = await db.select({profileId:assets.profileId,deletedAt:assets.deletedAt}).from(assets).where(eq(assets.id,a.id)).limit(1);
    if (!existing || existing.profileId !== profileId) return jsonError("素材编号冲突，请重新导入",409);
    if (existing.deletedAt != null) return jsonError("素材已在回收站，请先恢复后再使用",409);
    return NextResponse.json({ ok: true, inserted: false });
  });
}
