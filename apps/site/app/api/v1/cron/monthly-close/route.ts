import { NextResponse } from "next/server";
import { and, eq, lte, sql } from "drizzle-orm";
import { withCronAuth } from "@/lib/cron/withCronAuth";
import { getDb } from "@/lib/db/client";
import { plans, subscriptions } from "@/lib/db/schema";
import { genId } from "@gravity/core";
import { currentPeriodRange } from "@/lib/billing/plansData";
import { writeAlert } from "@/lib/alerts/outbox";

export const runtime = "nodejs";

/**
 * 24-A §8.1 + §8.2:月底自动生成 invoice(issued) + 邮件通知
 *
 * 流程:
 * 1. 找所有 active 订阅(且 current_period_end ≤ now)
 * 2. 给每个生成 invoice(status='issued', issued_at=now,v1 简化无需对账)
 *    - subtotal_cents = plans.price_cents
 *    - overage_cents = 0(本期硬限,不超量)
 *    - total_cents = subtotal_cents + overage_cents
 *    - period_start = subscription.current_period_start
 *    - period_end = subscription.current_period_end
 * 3. 订阅续期:current_period_start = 旧的 end,end = end + 1 month
 * 4. 写 invoice.issued outbox 邮件(走 22- 管道 → drain 触发 Resend)
 *
 * 幂等:对 (user_id, period_start) 已存在的 invoice 不再生成。
 */

export async function POST(req: Request) {
  const auth = withCronAuth(req);
  if ("response" in auth) return auth.response;
  const t0 = Date.now();
  const db = getDb();

  try {
    const now = new Date();
    const candidates = await db
      .select({
        subId: subscriptions.id,
        userId: subscriptions.userId,
        planId: subscriptions.planId,
        periodStart: subscriptions.currentPeriodStart,
        periodEnd: subscriptions.currentPeriodEnd,
        priceCents: plans.priceCents,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(
        and(
          eq(subscriptions.status, "active"),
          lte(subscriptions.currentPeriodEnd, now),
        ),
      );

    let created = 0;
    let skippedDuplicate = 0;
    let renewed = 0;
    let alertErrors = 0;

    for (const c of candidates) {
      // 幂等:同 user_id + period_start 已有 invoice 跳过
      const dup = await db.execute(sql`
        SELECT id FROM invoices
         WHERE user_id = ${c.userId} AND period_start = ${c.periodStart}
         LIMIT 1
      `);
      if ((dup.rows ?? []).length > 0) {
        skippedDuplicate++;
        continue;
      }

      const invoiceId = `inv_${c.periodStart.toISOString().slice(0, 7).replace("-", "_")}_${c.userId}`;
      await db.execute(sql`
        INSERT INTO invoices (
          id, user_id, subscription_id, period_start, period_end,
          subtotal_cents, overage_cents, total_cents, currency, status,
          issued_at, created_at, updated_at
        ) VALUES (
          ${invoiceId}, ${c.userId}, ${c.subId}, ${c.periodStart}, ${c.periodEnd},
          ${c.priceCents}, 0, ${c.priceCents}, 'CNY', 'issued',
          now(), now(), now()
        )
        ON CONFLICT (id) DO NOTHING
      `);
      created++;

      // 订阅续期到下个周期
      const nextStart = c.periodEnd;
      const nextEnd = new Date(nextStart);
      nextEnd.setUTCMonth(nextEnd.getUTCMonth() + 1);
      await db
        .update(subscriptions)
        .set({
          currentPeriodStart: nextStart,
          currentPeriodEnd: nextEnd,
          updatedAt: new Date(),
        })
        .where(eq(subscriptions.id, c.subId));
      renewed++;

      // 写 invoice.issued 告警 outbox(走 22- 管道 → Resend 邮件)
      // 失败仅计数(不影响主流程)
      try {
        const period = c.periodStart.toISOString().slice(0, 7);
        await writeAlert({
          userId: c.userId,
          tenantId: c.userId,
          eventType: "invoice.issued",
          templateVars: {
            period,                                  // e.g. "2026-09"
            totalAmount: `CNY ${(c.priceCents / 100).toFixed(2)}`,
            invoiceId,
          },
          dedupeKey: `invoice:issued:${invoiceId}`,
        });
      } catch (err) {
        console.error("[cron/monthly-close] 写 invoice.issued outbox 失败:", err);
        alertErrors++;
      }
    }

    return NextResponse.json({
      ok: true,
      tookMs: Date.now() - t0,
      candidates: candidates.length,
      created,
      skippedDuplicate,
      renewed,
      alertErrors,
    });
  } catch (err) {
    console.error("[cron/monthly-close]", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
