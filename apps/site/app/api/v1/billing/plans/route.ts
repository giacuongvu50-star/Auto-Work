import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import { loadEntitlements, loadPlanActive } from "@/lib/billing/entitlements";
import { getDb } from "@/lib/db/client";
import { plans } from "@/lib/db/schema";

import { mockPaymentsAllowed } from "@/lib/billing/paymentProviders";

export const runtime = "nodejs";

/** 24-A §7.1:用户端拉可用 plan(订阅页 / 升级引导用) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const db = getDb();
  const rows = await db
    .select({
      id: plans.id,
      displayName: plans.displayName,
      priceCents: plans.priceCents,
      currency: plans.currency,
      monthlyQuota: plans.monthlyQuota,
      entitlements: plans.entitlements,
      overagePolicy: plans.overagePolicy,
    })
    .from(plans)
    .orderBy(plans.priceCents);

  // 两处都必须是**生效值**,不能是 `plans` 里的裸基线:
  // - 权益:否则会出现「界面写 5、实际按 3 拦」;
  // - 在售:下架/上架现在也能被管理员覆写,所以 **不能** 再靠 SQL 的 `where(active = true)`
  //   过滤 —— 那样后台把某个档位上架了也仍旧不出现。
  const items = (
    await Promise.all(
      rows.map(async (row) => ({
        ...row,
        checkoutAvailable: mockPaymentsAllowed(),
        entitlements: (await loadEntitlements(row.id)) ?? row.entitlements,
        active: (await loadPlanActive(row.id)) ?? false,
      })),
    )
  ).filter((row) => row.active);

  return NextResponse.json({ ok: true, items });
}
