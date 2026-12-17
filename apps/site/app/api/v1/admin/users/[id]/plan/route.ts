import { audited } from "@/lib/admin/audit";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { requireWrite } from "@/lib/admin/requireAdmin";
import { getDb } from "@/lib/db/client";
import { ACTIVE_PLAN_IDS } from "@/lib/billing/plansData";
import { plans, users } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 24-A §7.1:admin 改用户 plan(补偿 / 客服介入)
 * Body: { plan: <在售档位 id> }
 * 走 users.plan 字段直接改,tenant_quotas.limit_value 在下次 consumeQuota 调用时
 * 自动同步(quota.ts:如果 row 存在但 limitValue 不匹配 → update)。
 *
 * 只接受**在售**档位:下架档位(`active: false`)仍在 plans 表里,但已不再提供 ——
 * 补偿路径不该把用户设到一个买不到的档位上。
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireWrite(req);
  if ("response" in auth) return auth.response;
  return audited(`api:${auth.user.id}`,"user.plan",new URL(req.url).pathname,async()=>{
  const { id } = await ctx.params;

  let body: { plan?: string };
  try {
    body = (await req.json()) as typeof body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "请求体须为 JSON 对象" }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const newPlan = body.plan;
  if (!newPlan || !ACTIVE_PLAN_IDS.includes(newPlan)) {
    return NextResponse.json(
      { error: `plan 必须是在售档位之一:${ACTIVE_PLAN_IDS.join(" / ")}` },
      { status: 400 },
    );
  }

  // 验证 plan 元数据存在(防御性)
  const planRows = await getDb().select().from(plans).where(eq(plans.id, newPlan)).limit(1);
  if (planRows.length === 0) {
    return NextResponse.json({ error: `plan ${newPlan} 在 plans 表不存在` }, { status: 404 });
  }

  const r = await getDb()
    .update(users)
    .set({ plan: newPlan })
    .where(eq(users.id, id))
    .returning({ id: users.id, plan: users.plan });
  if (r.length === 0) {
    return NextResponse.json({ error: "user 不存在" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, userId: id, plan: r[0].plan });
  });
}
