import { NextResponse } from "next/server";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { withCronAuth } from "@/lib/cron/withCronAuth";
import { getDb } from "@/lib/db/client";
import { subscriptions, users } from "@/lib/db/schema";
import { writeAlert } from "@/lib/alerts/outbox";

export const runtime = "nodejs";

/**
 * 24-A §6.6 续费 cron
 *
 * check-renewals(每天 09:00):
 * - 扫 status='active' 且 current_period_end ∈ [now, now+3 days] 的订阅
 * - 写 subscription.renewal_failed 告警(预告式 — 提前 3 天通知用户续费)
 *   注:v1 没接真微信/支付宝代扣,本 cron 不发真实扣款请求,只发"即将到期"告警,
 *   让用户主动去 Settings 续费(沿 24-A §6.1 决策 #3 / §6.2)
 *
 * 真接入代扣后:本 cron 改成"先发真扣款请求 → 失败再告警",走 failPayment() 流程。
 */

export async function POST(req: Request) {
  const auth = withCronAuth(req);
  if ("response" in auth) return auth.response;
  const t0 = Date.now();
  const db = getDb();
  const now = new Date();
  const threeDaysLater = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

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
          gte(subscriptions.currentPeriodEnd, now),
          lte(subscriptions.currentPeriodEnd, threeDaysLater),
        ),
      );

    let notified = 0;
    let alertErrors = 0;
    for (const c of candidates) {
      try {
        await writeAlert({
          userId: c.userId,
          tenantId: c.userId,
          eventType: "subscription.renewal_failed",  // v1:复用此事件名当"即将到期"预告;真代扣失败也用它
          templateVars: {
            planId: c.planId,
            periodEnd: c.periodEnd.toISOString(),
            reason: "subscription_expiring_soon",
          },
          dedupeKey: `sub:renewal:${c.subId}:${c.periodEnd.toISOString().slice(0, 10)}`,
        });
        notified++;
      } catch (err) {
        console.error("[cron/check-renewals] 写 outbox 失败:", err);
        alertErrors++;
      }
    }

    return NextResponse.json({
      ok: true,
      tookMs: Date.now() - t0,
      candidates: candidates.length,
      notified,
      alertErrors,
    });
  } catch (err) {
    console.error("[cron/check-renewals]", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
