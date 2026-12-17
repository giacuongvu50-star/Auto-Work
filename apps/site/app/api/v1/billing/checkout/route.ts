import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import { createPaymentIntent } from "@/lib/billing/checkout";
import { PAID_PLAN_IDS } from "@/lib/billing/plansData";

import { PaymentsUnavailableError } from "@/lib/billing/paymentProviders";

export const runtime = "nodejs";

/** 24-A §7.1:用户发起订阅 checkout
 * Body: { planId: 'pro'|'business', provider?: 'mock'|'wechat'|'alipay' }
 * 返回: { intentId, providerIntentId, checkoutUrl, amountCents }
 * 客户端收到 checkoutUrl 后,跳转到该 URL(modal / redirect)走支付窗口
 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  let body: { planId?: string; provider?: "mock" | "wechat" | "alipay" };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || (body.provider !== undefined && !["mock", "wechat", "alipay"].includes(body.provider))) {
    return NextResponse.json({ error: "无效支付渠道" }, { status: 400 });
  }
  if (!body.planId || !PAID_PLAN_IDS.includes(body.planId)) {
    return NextResponse.json(
      { error: `planId 必须是付费档位之一:${PAID_PLAN_IDS.join(" / ")}` },
      { status: 400 },
    );
  }

  try {
    const result = await createPaymentIntent({
      userId: auth.user.id,
      planId: body.planId,
      provider: body.provider,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof PaymentsUnavailableError) return NextResponse.json({ error: err.message }, { status: 503 });
    console.error("[billing/checkout]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
