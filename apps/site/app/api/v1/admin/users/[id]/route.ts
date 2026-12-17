import { NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/admin/requireAdmin";
import { getDb } from "@/lib/db/client";
import { invoices, subscriptions, usageRecords, users } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 24-A §7.1:admin 看单个用户详情(用户基础 + 当前订阅 + 当月用量 + 最近 5 张账单) */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;

  const db = getDb();
  const userRows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  const user = userRows[0];
  if (!user) {
    return NextResponse.json({ error: "user 不存在" }, { status: 404 });
  }

  const subs = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, id))
    .orderBy(desc(subscriptions.createdAt))
    .limit(3);

  const usage = await db
    .select({
      kind: usageRecords.kind,
      totalTokens: sql<number>`COALESCE(SUM(${usageRecords.totalTokens}), 0)`,
    })
    .from(usageRecords)
    .where(sql`${usageRecords.userId} = ${id} AND ${usageRecords.occurredAt} >= date_trunc('month', now())`)
    .groupBy(usageRecords.kind);

  const inv = await db
    .select({
      id: invoices.id,
      periodStart: invoices.periodStart,
      periodEnd: invoices.periodEnd,
      totalCents: invoices.totalCents,
      status: invoices.status,
      issuedAt: invoices.issuedAt,
      paidAt: invoices.paidAt,
    })
    .from(invoices)
    .where(eq(invoices.userId, id))
    .orderBy(desc(invoices.periodStart))
    .limit(5);

  return NextResponse.json({
    ok: true,
    user: {
      id: user.id,
      email: user.email,
      plan: user.plan,
      planRenewsAt: user.planRenewsAt,
      subscriptionStatus: user.subscriptionStatus,
      billingEmail: user.billingEmail,
      createdAt: user.createdAt,
    },
    subscriptions: subs,
    usageThisMonth: usage,
    recentInvoices: inv,
  });
}
