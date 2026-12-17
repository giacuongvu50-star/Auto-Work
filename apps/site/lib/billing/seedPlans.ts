import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { plans } from "@/lib/db/schema";
import { PLANS_SEED } from "./plansData";

/**
 * 把 PLANS_SEED upsert 进 `public.plans` 表。
 *
 * 行为:
 * - 启动时跑(NEXT_RUNTIME=nodejs + DATABASE_URL 配置时,见 instrumentation.ts)
 * - 已有 row 走 ON CONFLICT DO UPDATE:价格 / 配额 / display_name 调整后
 *   下次启动自动生效(不需要手工 migration)
 * - 不抛错失败(已通过 migrate.test.ts 验证 schema 存在)
 *
 * 后续扩展:
 * - 加 plan tier(enterprise / education 折扣),只改 PLANS_SEED,启动自动 seed
 * - 加 archived 状态(下架老 plan):用 `active: false` 软关
 */
export async function seedPlans(): Promise<void> {
  const db = getDb();
  for (const plan of PLANS_SEED) {
    await db
      .insert(plans)
      .values({
        id: plan.id,
        displayName: plan.displayName,
        priceCents: plan.priceCents,
        currency: plan.currency,
        monthlyQuota: plan.monthlyQuota,
        entitlements: plan.entitlements,
        overagePolicy: plan.overagePolicy,
        active: plan.active,
      })
      .onConflictDoUpdate({
        target: plans.id,
        set: {
          displayName: plan.displayName,
          priceCents: plan.priceCents,
          currency: plan.currency,
          monthlyQuota: plan.monthlyQuota,
          entitlements: plan.entitlements,
          overagePolicy: plan.overagePolicy,
          active: plan.active,
          updatedAt: sql`now()`,
        },
      });
  }
}
