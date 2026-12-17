import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { paymentIntents, plans, subscriptions, users } from "@/lib/db/schema";
import { genId } from "@gravity/core";
import { currentPeriodRange } from "./plansData";
import { getPaymentProvider, mockPaymentsAllowed, PaymentsUnavailableError, type PaymentProvider } from "./paymentProviders";
import { writeAlert } from "@/lib/alerts/outbox";

/**
 * 支付业务核心(24-A §7.3)
 *
 * createPaymentIntent:创建 payment_intent(pending) + 调 provider.createPayment
 * completePayment:webhook 调,改 intent=succeeded + 改 users.plan + 创建 active subscription
 * failPayment:webhook 调,改 intent=failed + 写 payment.failed 告警 outbox
 */

const SITE_BASE_URL = () => process.env.NEXT_PUBLIC_SITE_URL ?? "http://127.0.0.1:3000";

export interface CreateCheckoutInput {
  userId: string;
  /** 档位 id。合法性由调用方按 `PAID_PLAN_IDS`(plansData 派生)校验 —— 不在这里
   *  写死联合类型,否则每加一档都要改三处 */
  planId: string;
  provider?: "mock" | "wechat" | "alipay";
}

export interface CreateCheckoutResult {
  intentId: string;
  providerIntentId: string;
  checkoutUrl: string;
  amountCents: number;
}

export async function createPaymentIntent(input: CreateCheckoutInput): Promise<CreateCheckoutResult> {
  const provider: PaymentProvider = getPaymentProvider(input.provider ?? "mock", SITE_BASE_URL());
  const db = getDb();
  const planRows = await db.select().from(plans).where(eq(plans.id, input.planId)).limit(1);
  const plan = planRows[0];
  if (!plan) {
    throw new Error(`plan ${input.planId} 不存在`);
  }
  if (input.planId === "free") {
    throw new Error("Free 档不需要 checkout,直接调 admin 改 plan 即可");
  }

  const intentId = genId("pi");
  const created = await provider.createPayment({
    intentId,
    amountCents: plan.priceCents,
    currency: plan.currency as "CNY",
    userId: input.userId,
    planId: plan.id,
  });

  await db.insert(paymentIntents).values({
    id: intentId,
    userId: input.userId,
    planId: plan.id,
    amountCents: plan.priceCents,
    currency: plan.currency,
    provider: provider.name,
    providerIntentId: created.providerIntentId,
    status: "pending",
  });

  return {
    intentId,
    providerIntentId: created.providerIntentId,
    checkoutUrl: created.checkoutUrl,
    amountCents: plan.priceCents,
  };
}

/** webhook 收到成功回调:落 subscription + 改 users.plan + 触发 plan.changed 告警 */
export async function completePayment(
  providerIntentId: string,
  provider: string,
): Promise<{ ok: true; intentId: string } | { ok: false; reason: string }> {
  if (provider === "mock" && !mockPaymentsAllowed()) throw new PaymentsUnavailableError();
  const db = getDb();

  const intentRows = await db
    .select()
    .from(paymentIntents)
    .where(
      and(
        eq(paymentIntents.providerIntentId, providerIntentId),
        eq(paymentIntents.provider, provider),
      ),
    )
    .limit(1);
  const intent = intentRows[0];
  if (!intent) {
    return { ok: false, reason: "payment_intent 不存在" };
  }
  if (intent.status === "succeeded") {
    return { ok: true, intentId: intent.id }; // 幂等
  }
  // canceled 也放行(docs/24 §6.7):checkout 页由渠道托管,用户点「取消订单」
  // **拦不住**他在那个页面上继续把款付掉。这时候若按「非 pending 一律拒绝」,
  // 就是收了钱不发货。钱到了就认账 —— 支付路径上的安全默认。
  if (intent.status !== "pending" && intent.status !== "canceled") {
    return { ok: false, reason: `payment_intent 状态为 ${intent.status},不可改 succeeded` };
  }

  // 1) 改 intent
  await db
    .update(paymentIntents)
    .set({
      status: "succeeded",
      succeededAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(paymentIntents.id, intent.id));

  // 2) 找现有 active 订阅(若有)→ cancel;否则新建
  const existingSub = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, intent.userId), eq(subscriptions.status, "active")))
    .limit(1);
  if (existingSub[0]) {
    await db
      .update(subscriptions)
      .set({ status: "canceled", updatedAt: new Date() })
      .where(eq(subscriptions.id, existingSub[0].id));
  }

  const period = currentPeriodRange();
  const subId = genId("sub");
  await db.insert(subscriptions).values({
    id: subId,
    userId: intent.userId,
    planId: intent.planId,
    status: "active",
    startedAt: new Date(),
    currentPeriodStart: new Date(period.periodStart),
    currentPeriodEnd: new Date(period.periodEnd),
    cancelAtPeriodEnd: false,
  });

  // 3) 改 users.plan + subscription_status
  const fromPlanRow = await db.select({ plan: users.plan }).from(users).where(eq(users.id, intent.userId)).limit(1);
  const fromPlanId = fromPlanRow[0]?.plan ?? "free";
  await db
    .update(users)
    .set({ plan: intent.planId, subscriptionStatus: "active" })
    .where(eq(users.id, intent.userId));

  // 4) 触发 plan.changed 告警(失败不抛)
  try {
    await writeAlert({
      userId: intent.userId,
      tenantId: intent.userId, // v1 简化为 1 user = 1 tenant
      eventType: "plan.changed",
      templateVars: {
        fromPlanId,
        toPlanId: intent.planId,
        subscriptionId: subId,
      },
      dedupeKey: `plan:${intent.userId}:${period.periodStart}`,
    });
  } catch (err) {
    console.error("[billing/checkout] 写 plan.changed outbox 失败:", err);
  }

  return { ok: true, intentId: intent.id };
}

/** webhook 收到失败回调:改 intent + 写 payment.failed 告警 */
export async function failPayment(
  providerIntentId: string,
  provider: string,
  reason: string,
): Promise<{ ok: true; intentId: string } | { ok: false; reason: string }> {
  if (provider === "mock" && !mockPaymentsAllowed()) throw new PaymentsUnavailableError();
  const db = getDb();
  const intentRows = await db
    .select()
    .from(paymentIntents)
    .where(
      and(
        eq(paymentIntents.providerIntentId, providerIntentId),
        eq(paymentIntents.provider, provider),
      ),
    )
    .limit(1);
  const intent = intentRows[0];
  if (!intent) return { ok: false, reason: "payment_intent 不存在" };
  if (intent.status === "failed") return { ok: true, intentId: intent.id };

  await db
    .update(paymentIntents)
    .set({
      status: "failed",
      failureReason: reason.slice(0, 200),
      updatedAt: new Date(),
    })
    .where(eq(paymentIntents.id, intent.id));

  try {
    await writeAlert({
      userId: intent.userId,
      tenantId: intent.userId,
      eventType: "payment.failed",
      templateVars: {
        provider: intent.provider,
        reason: reason.slice(0, 200),
        intentId: intent.id,
      },
      dedupeKey: `pay:${intent.id}`,
    });
  } catch (err) {
    console.error("[billing/checkout] 写 payment.failed outbox 失败:", err);
  }

  return { ok: true, intentId: intent.id };
}

/**
 * 用户主动取消待支付订单(docs/24 §6.7)。
 *
 * 只允许 `pending → canceled` 的单向迁移:已成功 / 已失败 / 已退款一律拒绝 ——
 * 调用方据此给用户准确反馈,而不是让它看起来「取消了」实则没动。
 * 重复取消是幂等的(用户手抖点两下不该报错)。
 *
 * 归属校验失败与「订单不存在」返回同一句话:不泄露别人的订单是否存在。
 *
 * ⚠️ 取消**拦不住**用户继续付款(checkout 页由渠道托管),所以 completePayment
 * 对 canceled 仍然认账 —— 两处必须一起看。
 */
export async function cancelPaymentIntent(input: {
  intentId: string;
  userId: string;
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const db = getDb();
  const rows = await db
    .select()
    .from(paymentIntents)
    .where(eq(paymentIntents.id, input.intentId))
    .limit(1);
  const intent = rows[0];
  if (!intent || intent.userId !== input.userId) {
    return { ok: false, reason: "订单不存在" };
  }
  if (intent.status === "canceled") return { ok: true }; // 幂等
  if (intent.status !== "pending") {
    return { ok: false, reason: `订单状态为 ${intent.status},不能取消` };
  }

  await db
    .update(paymentIntents)
    .set({ status: "canceled", updatedAt: new Date() })
    .where(eq(paymentIntents.id, intent.id));
  return { ok: true };
}
