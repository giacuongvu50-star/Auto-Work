import { withRequestTenant } from "@/lib/db/workspaceContext";
import { desc, isNotNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import type { ProfileListItem } from "@/lib/db/profileListItem";
import { profiles } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 回收站:已归档档案,按归档时间倒序(对应 listArchivedProfiles) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const rows = await db
      .select()
      .from(profiles)
      .where(isNotNull(profiles.deletedAt))
      .orderBy(desc(profiles.deletedAt));
    const items: ProfileListItem[] = rows.map((row) => {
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
