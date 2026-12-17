import { NextResponse } from "next/server";
import { eq, sql, and, gte } from "drizzle-orm";
import { requireAdmin } from "@/lib/admin/requireAdmin";
import { getDb } from "@/lib/db/client";
import { subscriptions, users } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 24-A §7.1:admin 看当前 MRR
 * MRR = SUM(plans.price_cents) WHERE subscriptions.status IN ('active', 'past_due')
 * 简化版:不在 trial / cancel_at_period_end 等复杂状态,只看 active + past_due。
 * 货币统一 CNY(分),前端展示时 ÷ 100。
 */
export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;
  const db = getDb();

  // 1) MRR(单位:分)
  const mrrRows = await db.execute(sql`
    SELECT COALESCE(SUM(p.price_cents), 0)::bigint AS mrr_cents
      FROM subscriptions s
      JOIN plans p ON p.id = s.plan_id
     WHERE s.status IN ('active', 'past_due')
  `);
  const mrrCents = Number((mrrRows.rows ?? [])[0]?.mrr_cents ?? 0);

  // 2) 各 plan 活跃订阅数
  const breakdown = await db
    .select({
      plan: subscriptions.planId,
      count: sql<number>`COUNT(*)::int`,
    })
    .from(subscriptions)
    .where(sql`${subscriptions.status} IN ('active', 'past_due')`)
    .groupBy(subscriptions.planId);

  // 3) 本月新增用户(用于 MRR 增长趋势)
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const newUsersRow = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(users)
    .where(gte(users.createdAt, monthStart));
  const newUsersThisMonth = newUsersRow[0]?.count ?? 0;

  return NextResponse.json({
    ok: true,
    mrrCents,
    mrmCny: mrrCents / 100,
    currency: "CNY",
    planBreakdown: breakdown,
    newUsersThisMonth,
  });
}
