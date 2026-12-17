import { withRequestTenant } from "@/lib/db/workspaceContext";
import { asc, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import type { ProfileListItem } from "@/lib/db/profileListItem";
import { profiles } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 全部档案(对应 listProfiles,双轨混排,按创建时间升序) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  return withRequestTenant(req, auth.user.id, async (db) => {
    // 已归档的不出现在切换器里(回收站走 /profiles/archived)
    const rows = await db
      .select()
      .from(profiles)
      .where(isNull(profiles.deletedAt))
      .orderBy(asc(profiles.createdAt));
    // L3 一致:list 响应统一 ProfileListItem,总是带 deletedAt
    const items: ProfileListItem[] = rows.map((row) => {
      // row.data 旧 schema 可能含 deletedAt 键(老客户端写入),解构掉
      // data blob 里的 deletedAt,防覆盖顶层 row.deletedAt
      const { deletedAt: _drop, ...data } = row.data;
      return {
        ...data,
        id: row.id,
        kind: row.kind,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        deletedAt: row.deletedAt,
      };
    });
    return NextResponse.json({ profiles: items });
  });
}
