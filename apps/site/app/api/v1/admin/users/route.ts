import { NextResponse } from "next/server";
import { desc, eq, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/admin/requireAdmin";
import { getDb } from "@/lib/db/client";
import { subscriptions, users } from "@/lib/db/schema";

export const runtime = "nodejs";

/**
 * 24-A §7.1:admin 列用户(含当前 plan + 订阅状态)
 * Query: plan(过滤), limit(默认 50,最大 200), offset
 */
export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;

  const url = new URL(req.url);
  const planFilter = url.searchParams.get("plan");
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0));

  const db = getDb();
  const baseQuery = db
    .select({
      id: users.id,
      email: users.email,
      plan: users.plan,
      planRenewsAt: users.planRenewsAt,
      subscriptionStatus: users.subscriptionStatus,
      billingEmail: users.billingEmail,
      createdAt: users.createdAt,
    })
    .from(users);
  const rows = planFilter
    ? await baseQuery.where(eq(users.plan, planFilter)).orderBy(desc(users.createdAt)).limit(limit).offset(offset)
    : await baseQuery.orderBy(desc(users.createdAt)).limit(limit).offset(offset);

  return NextResponse.json({ ok: true, count: rows.length, items: rows });
}
