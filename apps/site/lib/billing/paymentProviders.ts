/**
 * 支付 provider 抽象(24-A §7.3)
 *
 * v1:MockProvider(开发 + dogfooding,真付走 webhook mock 路由直接调 succeed)
 * v1:WeChatPay / Alipay 占位(not implemented,留 PR-A7 后续接真 SDK)
 *
 * 接口:createPayment(intent) → { providerIntentId, ... } 用于 webhook 幂等匹配
 *      verifyWebhook(headers, body) → { intentId, status } 验证回调真实性
 */

export interface PaymentIntentInput {
  intentId: string;
  amountCents: number;
  currency: "CNY";
  userId: string;
  planId: string;
}

export interface CreatePaymentResult {
  providerIntentId: string;
  /** 客户端跳转 URL(mock 时返本站的 /api/v1/billing/webhook/mock?intent_id=... 直接回调) */
  checkoutUrl: string;
  /** 额外元数据(mock: 空;真: 二维码 / 微信 prepay_id) */
  metadata?: Record<string, unknown>;
}

export type WebhookStatus = "succeeded" | "failed";

export interface VerifiedWebhook {
  providerIntentId: string;
  status: WebhookStatus;
  failureReason?: string;
}

export interface PaymentProvider {
  readonly name: "mock" | "wechat" | "alipay";
  createPayment(input: PaymentIntentInput): Promise<CreatePaymentResult>;
  verifyWebhook(headers: Record<string, string>, rawBody: string): Promise<VerifiedWebhook>;
}

/** Mock provider — dev / dogfooding 用,真接 SDK 时代替 */
export class MockPaymentProvider implements PaymentProvider {
  readonly name = "mock" as const;
  constructor(private siteBaseUrl: string) {}
  async createPayment(input: PaymentIntentInput): Promise<CreatePaymentResult> {
    return {
      providerIntentId: `mock_${input.intentId}`,
      // 指向**人看的模拟收银台**,而不是 webhook 的 API 地址 —— 后者在浏览器里打开
      // 只会看到一串 JSON,而且「打开即付款成功」,用户完全看不懂发生了什么。
      checkoutUrl: `${this.siteBaseUrl}/pay/mock?intent_id=${input.intentId}`,
      metadata: { mode: "mock", siteBaseUrl: this.siteBaseUrl },
    };
  }
  async verifyWebhook(_headers: Record<string, string>, _rawBody: string): Promise<VerifiedWebhook> {
    // mock:webhook 路由直接传 intent_id,无需签名
    return { providerIntentId: "", status: "succeeded" };
  }
}

/** 微信支付占位(PR-A7 后接真 SDK) */
export class WeChatPayProvider implements PaymentProvider {
  readonly name = "wechat" as const;
  async createPayment(_input: PaymentIntentInput): Promise<CreatePaymentResult> {
    throw new Error("WeChatPay 尚未实现,见 24-A §10 开放决策 #5");
  }
  async verifyWebhook(_headers: Record<string, string>, _rawBody: string): Promise<VerifiedWebhook> {
    throw new Error("WeChatPay 尚未实现,见 24-A §10 开放决策 #5");
  }
}

/** 支付宝占位 */
export class AlipayProvider implements PaymentProvider {
  readonly name = "alipay" as const;
  async createPayment(_input: PaymentIntentInput): Promise<CreatePaymentResult> {
    throw new Error("Alipay 尚未实现,见 24-A §10 开放决策 #5");
  }
  async verifyWebhook(_headers: Record<string, string>, _rawBody: string): Promise<VerifiedWebhook> {
    throw new Error("Alipay 尚未实现,见 24-A §10 开放决策 #5");
  }
}

export class PaymentsUnavailableError extends Error {
  constructor() { super("支付暂未开放"); }
}

export function mockPaymentsAllowed(): boolean {
  return process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
}

export function getPaymentProvider(name: string, siteBaseUrl: string): PaymentProvider {
  switch (name) {
    case "mock":
      if (!mockPaymentsAllowed()) throw new PaymentsUnavailableError();
      return new MockPaymentProvider(siteBaseUrl);
    case "wechat":
      throw new PaymentsUnavailableError();
    case "alipay":
      throw new PaymentsUnavailableError();
    default:
      throw new Error("无效支付渠道");
  }
}
