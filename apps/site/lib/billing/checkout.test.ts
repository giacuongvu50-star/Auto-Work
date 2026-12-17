import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { isPgAvailable, newPgClient, pgUrl } from "../db/__tests__/setup";
import { resetPool } from "../db/client";
import { cancelPaymentIntent, completePayment } from "./checkout";
import { seedPlans } from "./seedPlans";

/**
 * 待支付订单的取消(docs/24 §6.7,2026-09-22 定)。
 *
 * 关键不变量:
 * - 只能 `pending → canceled`;别人的单、已成功/已失败/已退款的单一律拒绝
 * - 重复取消幂等(用户手抖点两下不该报错)
 * - **已取消的单收到支付成功回调仍按成功处理** —— checkout 页由渠道托管,取消
 *   **拦不住**用户继续付款;这里若沿用「非 pending 一律拒绝」,就是收了钱不发货
 * - 归属校验失败与「订单不存在」返回同一句话,不泄露别人的单是否存在
 */

const skipIfNoPg = isPgAvailable() ? describe : describe.skip;

skipIfNoPg("待支付订单的取消(checkout.ts,docs/24 §6.7)", () => {
  let client: import("pg").Client;
  const createdUsers: string[] = [];

  beforeAll(async () => {
    // 同 contentRepo.test.ts:suite 里其他文件可能留下指向已 DROP 库的全局 pool
    await resetPool();
    process.env.DATABASE_URL = pgUrl();
    client = newPgClient();
    await client.connect();
    await seedPlans();
  });

  afterAll(async () => {
    for (const id of createdUsers) {
      await client.query(`DELETE FROM payment_intents WHERE user_id = $1`, [id]);
      await client.query(`DELETE FROM subscriptions WHERE user_id = $1`, [id]);
      await client.query(`DELETE FROM users WHERE id = $1`, [id]);
    }
    await client.end();
    await resetPool();
  });

  async function seedUser(): Promise<string> {
    const id = `user_${randomBytes(6).toString("hex")}`;
    createdUsers.push(id);
    await client.query(`INSERT INTO users (id, email, password_hash) VALUES ($1, $2, 'h')`, [
      id,
      `${id}@example.com`,
    ]);
    return id;
  }

  /** 造一笔 intent;返回够用的两个 id */
  async function seedIntent(userId: string, status = "pending") {
    const intentId = `pi_${randomBytes(6).toString("hex")}`;
    const providerIntentId = `mock_${intentId}`;
    await client.query(
      `INSERT INTO payment_intents
         (id, user_id, plan_id, amount_cents, currency, provider, provider_intent_id, status)
       VALUES ($1, $2, 'studio', 59900, 'CNY', 'mock', $3, $4)`,
      [intentId, userId, providerIntentId, status],
    );
    return { intentId, providerIntentId };
  }

  async function statusOf(intentId: string): Promise<string> {
    const r = await client.query<{ status: string }>(`SELECT status FROM payment_intents WHERE id = $1`, [intentId]);
    return r.rows[0].status;
  }

  it("pending → canceled", async () => {
    const userId = await seedUser();
    const { intentId } = await seedIntent(userId);

    expect(await cancelPaymentIntent({ intentId, userId })).toEqual({ ok: true });
    expect(await statusOf(intentId)).toBe("canceled");
  });

  it("重复取消幂等(手抖点两下不报错)", async () => {
    const userId = await seedUser();
    const { intentId } = await seedIntent(userId);

    await cancelPaymentIntent({ intentId, userId });
    expect(await cancelPaymentIntent({ intentId, userId })).toEqual({ ok: true });
    expect(await statusOf(intentId)).toBe("canceled");
  });

  it("别人的单 → 拒绝,且措辞与「不存在」一致(不泄露存在性)", async () => {
    const owner = await seedUser();
    const stranger = await seedUser();
    const { intentId } = await seedIntent(owner);

    const r = await cancelPaymentIntent({ intentId, userId: stranger });
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ reason: "订单不存在" });
    // 关键:单没被动过
    expect(await statusOf(intentId)).toBe("pending");
  });

  it("已成功的单不能取消(否则等于把已付款的订单撤掉)", async () => {
    const userId = await seedUser();
    const { intentId } = await seedIntent(userId, "succeeded");

    const r = await cancelPaymentIntent({ intentId, userId });
    expect(r.ok).toBe(false);
    expect(await statusOf(intentId)).toBe("succeeded");
  });

  it("**【§6.7 第 2 条】已取消的单收到支付成功回调 → 仍认账**", async () => {
    const userId = await seedUser();
    const { intentId, providerIntentId } = await seedIntent(userId);
    await cancelPaymentIntent({ intentId, userId });

    // 用户在 checkout 页上把款付掉了(取消拦不住),回调到达
    const result = await completePayment(providerIntentId, "mock");

    expect(result, "钱到了不能拒 —— 拒了就是收了钱不发货").toEqual({ ok: true, intentId });
    expect(await statusOf(intentId)).toBe("succeeded");

    const sub = await client.query<{ status: string }>(
      `SELECT status FROM subscriptions WHERE user_id = $1 AND plan_id = 'studio'`,
      [userId],
    );
    expect(sub.rows[0]?.status, "订阅要真的开出来").toBe("active");

    const u = await client.query<{ plan: string; subscription_status: string }>(
      `SELECT plan, subscription_status FROM users WHERE id = $1`,
      [userId],
    );
    expect(u.rows[0]).toMatchObject({ plan: "studio", subscription_status: "active" });
  });

  it("已失败的单仍然拒绝(回调只放行 canceled,不是把所有终态都放开)", async () => {
    const userId = await seedUser();
    const { providerIntentId } = await seedIntent(userId, "failed");

    const result = await completePayment(providerIntentId, "mock");
    expect(result.ok).toBe(false);
  });
});
