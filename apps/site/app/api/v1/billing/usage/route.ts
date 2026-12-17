import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";
import { usageRecords } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 24-A §7.1:用户查当前自然月用量(按 kind 分组聚合) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const db = getDb();
  const rows = await db
    .select({
      kind: usageRecords.kind,
      totalTokens: sql<number>`COALESCE(SUM(${usageRecords.totalTokens}), 0)::int`,
      calls: sql<number>`COUNT(*)::int`,
    })
    .from(usageRecords)
    .where(sql`${usageRecords.userId} = ${auth.user.id} AND ${usageRecords.occurredAt} >= date_trunc('month', now())`)
    .groupBy(usageRecords.kind);

  return NextResponse.json({ ok: true, period: "current_month", items: rows });
}
