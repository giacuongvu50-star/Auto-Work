import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, isNotNull, lt } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import { assets } from "@/lib/db/tenantSchema";
import { ASSET_TRASH_MS } from "@gravity/core";

export const runtime = "nodejs";

/** 清除回收站里超过保留期(`ASSET_TRASH_DAYS`,与客户端倒计时同源)的素材元数据,返回被清除的文件路径供客户端删本地文件 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const cutoff = Date.now() - ASSET_TRASH_MS;

  return withRequestTenant(req, auth.user.id, async (db) => {
    // ORANGE #8:SELECT-then-delete 非原子,中间可能插入 POST /assets/[id]/restore
    // 导致文件路径已 unlink 给客户端、但行被恢复指向已删除文件。
    // 改成 DELETE ... RETURNING,SELECT 与 DELETE 在同一 PG 语句内,无法被并发插入打断。
    const purged = await db
      .delete(assets)
      .where(and(isNotNull(assets.deletedAt), lt(assets.deletedAt, cutoff)))
      .returning({ id: assets.id, filePath: assets.filePath });
    return NextResponse.json({ purged });
  });
}
