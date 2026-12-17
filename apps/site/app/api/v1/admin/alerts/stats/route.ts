import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/admin/requireAdmin";
import { getDb } from "@/lib/db/client";
import { alertOutbox } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 24-A §7.1:admin 看 outbox 各状态统计(快速看积压)
 * 给 admin dashboard 一个 quick view:总 pending / sent / failed_permanent
 * + 最早 pending 行的 created_at(判断"积压多久了")
 */
export async function GET(_req: Request) {
  const auth = await requireAdmin(_req);
  if ("response" in auth) return auth.response;
  const db = getDb();

  const stats = await db
    .select({
      status: alertOutbox.status,
      count: sql<number>`COUNT(*)::int`,
    })
    .from(alertOutbox)
    .groupBy(alertOutbox.status);

  const oldestPending = await db.execute(sql`
    SELECT MIN(created_at) AS oldest, MAX(created_at) AS newest
      FROM ${alertOutbox}
     WHERE status = 'pending'
  `);
  const oldest = (oldestPending.rows ?? [])[0];

  return NextResponse.json({
    ok: true,
    breakdown: stats,
    oldestPending: oldest?.oldest ?? null,
    newestPending: oldest?.newest ?? null,
  });
}
