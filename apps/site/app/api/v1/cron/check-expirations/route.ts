import { NextResponse } from "next/server";
import { and, eq, lt, sql } from "drizzle-orm";
import { withCronAuth } from "@/lib/cron/withCronAuth";
import { getDb } from "@/lib/db/client";
import { subscriptions, users } from "@/lib/db/schema";
import { writeAlert } from "@/lib/alerts/outbox";
import { currentPeriodRange } from "@/lib/billing/plansData";

export const runtime = "nodejs";

/**
 * 24-A §6.6 续费 / 到期 cron
 *
 * check-expirations(每天 04:00):
 * - 扫 status='active' 且 current_period_end < now 的订阅
 * - 改 subscriptions.status='expired'
 * - 改 users.subscription_status='inactive', plan 留 Pro/Business(用户可手动续)
 * - 写 subscription.expired 告警 outbox
 *
 * 注意:v1 没接真微信/支付宝代扣 SDK,本 cron 不发起续费请求,只标记过期
 * + 通知用户续费(走 Settings → Checkout)。
 */

export async function POST(req: Request) {
  const auth = withCronAuth(req);
  if ("response" in auth) return auth.response;
  const t0 = Date.now();
  const db = getDb();
  const now = new Date();

  try {
    const candidates = await db
      .select({
        subId: subscriptions.id,
        userId: subscriptions.userId,
        planId: subscriptions.planId,
        periodEnd: subscriptions.currentPeriodEnd,
      })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.status, "active"),
          lt(subscriptions.currentPeriodEnd, now),
        ),
      );

    let expired = 0;
    let alertErrors = 0;
    for (const c of candidates) {
      // 1) 标记 expired
      await db
        .update(subscriptions)
        .set({ status: "expired", updatedAt: new Date() })
        .where(eq(subscriptions.id, c.subId));
      // 2) 改 users.subscription_status(plan 保留,用户手动续)
      await db
        .update(users)
        .set({ subscriptionStatus: "inactive" })
        .where(eq(users.id, c.userId));
      // 3) 写 subscription.expired 告警 outbox(失败仅计数)
      try {
        await writeAlert({
          userId: c.userId,
          tenantId: c.userId,
          eventType: "subscription.expired",
          templateVars: {
            planId: c.planId,
            periodEnd: c.periodEnd.toISOString(),
          },
          dedupeKey: `sub:expired:${c.subId}`,
        });
        expired++;
      } catch (err) {
        console.error("[cron/check-expirations] 写 outbox 失败:", err);
        alertErrors++;
      }
    }

    return NextResponse.json({
      ok: true,
      tookMs: Date.now() - t0,
      candidates: candidates.length,
      expired,
      alertErrors,
    });
  } catch (err) {
    console.error("[cron/check-expirations]", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
