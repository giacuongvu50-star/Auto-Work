import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ db: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ getDb: mocks.db }));
import { getPaymentProvider, mockPaymentsAllowed } from "./paymentProviders";
import { completePayment, createPaymentIntent, failPayment } from "./checkout";
import { GET } from "@/app/api/v1/billing/webhook/mock/route";
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it("production refuses mock checkout, callback and direct business settlement before database access", async () => {
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("ALLOW_MOCK_PAYMENTS", "1");
  expect(mockPaymentsAllowed()).toBe(false);
  await expect(createPaymentIntent({ userId: "u", planId: "pro" })).rejects.toThrow("暂未开放");
  await expect(completePayment("mock_pi", "mock")).rejects.toThrow("暂未开放");
  await expect(failPayment("mock_pi", "mock", "failed")).rejects.toThrow("暂未开放");
  expect((await GET(new Request("https://example.com/api/v1/billing/webhook/mock?intent_id=pi"))).status).toBe(404);
  expect(mocks.db).not.toHaveBeenCalled();
});
it("unknown providers never fall back to mock; real providers stay unavailable until integration", () => {
  expect(() => getPaymentProvider("unknown", "http://localhost")).toThrow("无效支付渠道");
  for (const provider of ["wechat", "alipay"]) expect(() => getPaymentProvider(provider, "http://localhost")).toThrow("暂未开放");
});
it("development retains explicit mock checkout", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const result = await getPaymentProvider("mock", "http://localhost").createPayment({ intentId: "pi", amountCents: 100, currency: "CNY", userId: "u", planId: "pro" });
  expect(result.checkoutUrl).toBe("http://localhost/pay/mock?intent_id=pi");
});
