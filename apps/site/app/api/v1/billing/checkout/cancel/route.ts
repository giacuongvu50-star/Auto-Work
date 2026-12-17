import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { cancelPaymentIntent } from "@/lib/billing/checkout";

export const runtime = "nodejs";

/** docs/24 §6.7:用户主动取消待支付订单
 * Body: { intentId }
 *
 * 只允许取消 pending 的单(服务端校验,不靠客户端);重复取消幂等。
 * 取消后该单不再出现在 /billing/subscription 的待支付提示里。
 *
 * ⚠️ 取消拦不住用户继续付款 —— checkout 页由渠道托管。若之后收到支付成功回调,
 * completePayment 仍会认账(见 §6.7 第 2 条),不会出现「收了钱不发货」。
 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const intentId = body.intentId;
  if (typeof intentId !== "string" || !intentId) return jsonError("intentId 必填");

  const result = await cancelPaymentIntent({ intentId, userId: auth.user.id });
  if (!result.ok) {
    // 409:状态冲突(非 pending / 不存在),不是客户端参数错误
    return jsonError(result.reason, 409);
  }
  return NextResponse.json({ ok: true });
}
