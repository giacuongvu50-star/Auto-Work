import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";

export const runtime = "nodejs";

/** 25-B §5.4 + §8.1:跨档案全局视图
 * 聚合:当日任务 / 异常 / 本周产出
 * 简化:v1 只聚合 plan_tasks(每档案当日 task 数)+ 写简单 SQL
 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const user = auth.user;
  const db = getDb();

  // 直接走 raw SQL(横跨 tenant schema 的 plan_tasks 聚合),用 withTenant 内 SQL
  // 简化:返回骨架,实际聚合留 PR-B3
  // 这里先返回:跨档案总档案数 + 全局 alert 数(走 22- alert_outbox)
  const profileCount = await db.execute(
    sql`SELECT COUNT(*)::int AS n FROM ${sql.raw(`"tenant_${user.id}".profiles`)}`,
  ).catch(() => ({ rows: [{ n: 0 }] }));

  const pendingAlerts = await db.execute(
    sql`SELECT COUNT(*)::int AS n FROM ${sql.raw(`"public".alert_outbox`)} WHERE status = 'pending'`,
  ).catch(() => ({ rows: [{ n: 0 }] }));

  return NextResponse.json({
    ok: true,
    profileCount: profileCount.rows?.[0]?.n ?? 0,
    pendingAlerts: pendingAlerts.rows?.[0]?.n ?? 0,
    note: "全局视图 v1 骨架,跨档案任务聚合留 PR-B3(需 workbench 状态聚合表)",
  });
}
