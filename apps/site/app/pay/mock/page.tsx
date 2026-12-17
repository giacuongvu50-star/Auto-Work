import { mockPaymentsAllowed } from "@/lib/billing/paymentProviders";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { completePayment, failPayment } from "@/lib/billing/checkout";
import { getDb } from "@/lib/db/client";
import { paymentIntents, plans } from "@/lib/db/schema";

/**
 * 模拟支付页(开发 / dogfooding)。
 *
 * 为什么需要它:mock provider 原先返回的 `checkoutUrl` 直接指向 **webhook 的 API 地址**
 * (`/api/v1/billing/webhook/mock?...`),用户在浏览器里打开看到的是一串 JSON —— 而且
 * **打开即付款成功**,既不像支付、也看不出发生了什么(2026-09-18 实机反馈)。
 *
 * 现在把它变回一个「人看的页面」:显示这笔订单是什么档位 / 多少钱 / 当前状态,由用户
 * 点「模拟支付成功」或「模拟支付失败」来推进。真实支付渠道接上后,这个页面就会被
 * 微信 / 支付宝的收银台取代。
 *
 * **默认只在非生产可用**:生产始终关闭。mock webhook 和 server action 同此口径。
 */
export const dynamic = "force-dynamic";

function fmtMoney(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`;
}

const STATUS_LABELS: Record<string, string> = {
  pending: "待支付",
  succeeded: "已支付",
  failed: "支付失败",
};

export default async function MockPayPage({
  searchParams,
}: {
  searchParams: Promise<{ intent_id?: string }>;
}) {
  if (!mockPaymentsAllowed()) notFound();
  const { intent_id: intentId } = await searchParams;
  if (!intentId) notFound();

  const db = getDb();
  const rows = await db
    .select({
      id: paymentIntents.id,
      planId: paymentIntents.planId,
      amountCents: paymentIntents.amountCents,
      currency: paymentIntents.currency,
      status: paymentIntents.status,
      planName: plans.displayName,
    })
    .from(paymentIntents)
    .leftJoin(plans, eq(plans.id, paymentIntents.planId))
    .where(eq(paymentIntents.id, intentId))
    .limit(1);
  const intent = rows[0];
  if (!intent) notFound();

  /** 模拟支付结果:推进订单状态(与 webhook 走的是同一个 completePayment / failPayment) */
  async function settle(formData: FormData): Promise<void> {
    "use server";
    if (!mockPaymentsAllowed()) notFound();
    const id = String(formData.get("intent_id") ?? "");
    const outcome = String(formData.get("outcome") ?? "succeed");
    if (!id) return;
    if (outcome === "fail") {
      await failPayment(`mock_${id}`, "mock", "mock_fail(用户在模拟支付页选择失败)");
      return;
    }
    await completePayment(`mock_${id}`, "mock");
  }

  return (
    <div className="gravity-preauth" style={{ display: "grid", placeItems: "center", minHeight: "100vh" }}>
      <main
        style={{
          width: "min(460px, calc(100% - 40px))",
          padding: 32,
          borderRadius: 18,
          background: "#fff",
          border: "1px solid rgba(109,40,217,.18)",
          boxShadow: "0 24px 60px rgba(48,34,75,.12)",
        }}
      >
        <span style={{ fontSize: 11, letterSpacing: ".14em", color: "#6d28d9", fontWeight: 800 }}>
          MOCK PAYMENT
        </span>
        <h1 style={{ fontSize: 24, margin: "10px 0 6px" }}>模拟支付</h1>
        <p style={{ margin: "0 0 22px", color: "#777386", fontSize: 13, lineHeight: 1.7 }}>
          这是**开发环境的模拟收银台**,不是真实支付渠道。点下面的按钮推进这笔订单的状态,
          效果与微信 / 支付宝回调完全一致(走同一个 <code>completePayment</code>)。
        </p>

        <dl
          style={{
            display: "grid",
            gridTemplateColumns: "96px 1fr",
            gap: "10px 14px",
            margin: "0 0 22px",
            fontSize: 13,
          }}
        >
          <dt style={{ color: "#777386" }}>订单号</dt>
          <dd style={{ margin: 0, wordBreak: "break-all" }}>{intent.id}</dd>
          <dt style={{ color: "#777386" }}>档位</dt>
          <dd style={{ margin: 0 }}>{intent.planName ?? intent.planId}</dd>
          <dt style={{ color: "#777386" }}>金额</dt>
          <dd style={{ margin: 0, fontWeight: 700 }}>{fmtMoney(intent.amountCents)}</dd>
          <dt style={{ color: "#777386" }}>状态</dt>
          <dd style={{ margin: 0 }}>{STATUS_LABELS[intent.status] ?? intent.status}</dd>
        </dl>

        {intent.status === "pending" ? (
          <div style={{ display: "grid", gap: 10 }}>
            <form action={settle}>
              <input type="hidden" name="intent_id" value={intent.id} />
              <input type="hidden" name="outcome" value="succeed" />
              <button className="gravity-primary-button gravity-large" type="submit" style={{ width: "100%" }}>
                模拟支付成功
              </button>
            </form>
            <form action={settle}>
              <input type="hidden" name="intent_id" value={intent.id} />
              <input type="hidden" name="outcome" value="fail" />
              <button className="gravity-secondary-button gravity-large" type="submit" style={{ width: "100%" }}>
                模拟支付失败
              </button>
            </form>
          </div>
        ) : (
          <div
            style={{
              padding: "14px 16px",
              borderRadius: 10,
              background: intent.status === "succeeded" ? "#effaf4" : "#fdf0ed",
              border: `1px solid ${intent.status === "succeeded" ? "#ccebd9" : "#f3c2b8"}`,
              color: intent.status === "succeeded" ? "#397b57" : "#b4412c",
              fontSize: 13,
            }}
          >
            这笔订单已经{STATUS_LABELS[intent.status] ?? intent.status}。回到客户端点「刷新」即可看到最新状态。
          </div>
        )}

        <p style={{ margin: "18px 0 0", color: "#8a8592", fontSize: 11 }}>
          提交后会同步创建订阅并把账号档位切到该档位(与真实回调同一套逻辑)。
        </p>
      </main>
    </div>
  );
}
