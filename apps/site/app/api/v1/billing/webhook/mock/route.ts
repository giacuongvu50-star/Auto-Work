import { NextResponse } from "next/server";
import { completePayment, failPayment } from "@/lib/billing/checkout";

import { mockPaymentsAllowed } from "@/lib/billing/paymentProviders";

export const runtime = "nodejs";

/**
 * 24-A §7.3 mock webhook(开发 + dogfooding)
 *
 * GET /api/v1/billing/webhook/mock?intent_id=xxx&action=succeed
 *   → 调 completePayment(模拟用户已付)
 *   → 改 payment_intent.status='succeeded' + 创建 active subscription + 改 users.plan
 * GET ...&action=fail&reason=xxx
 *   → 调 failPayment(模拟支付失败)
 *
 * 真实集成时:微信 / 支付宝用各自 verifyWebhook() 验签后再调 completePayment / failPayment
 * 本路由(GET 形式)是 dev 便利,不暴露给生产(部署时 INTERNAL_API_KEY 校验或直接禁用)
 */
export async function GET(req: Request) {
  if (!mockPaymentsAllowed()) return NextResponse.json({ error: "未找到" }, { status: 404 });
  const url = new URL(req.url);
  const intentId = url.searchParams.get("intent_id");
  const action = url.searchParams.get("action") ?? "succeed";
  const reason = url.searchParams.get("reason") ?? "mock_fail";
  if (!intentId) {
    return NextResponse.json({ error: "intent_id 必填" }, { status: 400 });
  }

  if (!["fail", "succeed"].includes(action)) return NextResponse.json({ error: "无效操作" }, { status: 400 });
  if (action === "fail") {
    const r = await failPayment(`mock_${intentId}`, "mock", reason);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  }
  // 默认 succeed — provider_intent_id 形如 mock_{intentId}
  const r = await completePayment(`mock_${intentId}`, "mock");
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
