import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";
import { paymentIntents, subscriptions, users } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 24-A §7.1:用户查自己当前订阅 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const db = getDb();

  const userRows = await db
    .select({ plan: users.plan, subscriptionStatus: users.subscriptionStatus, planRenewsAt: users.planRenewsAt })
    .from(users)
    .where(eq(users.id, auth.user.id))
    .limit(1);
  const user = userRows[0];
  if (!user) return NextResponse.json({ error: "user 不存在" }, { status: 404 });

  const subRows = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, auth.user.id), eq(subscriptions.status, "active")))
    .orderBy(desc(subscriptions.createdAt))
    .limit(1);

  /**
   * 最近一笔待支付订单(用户点了升级、支付页还开着或已经关掉,都在这里)。
   *
   * 为什么服务端给这个:客户端原本靠一个本地字符串记住「我刚打开过浏览器」,
   * 而浏览器被关掉时客户端并不知道 —— 那条提示会一直挂着,哪怕支付早完成、
   * 档位已经变了。订单状态是事实,交给服务端说。
   *
   * 只取最近一笔:每次 checkout 都新建一条,重试后旧单仍停在 pending,页面只该
   * 关心最新那笔。
   */
  const pendingRows = await db
    .select({
      intentId: paymentIntents.id,
      planId: paymentIntents.planId,
      amountCents: paymentIntents.amountCents,
      createdAt: paymentIntents.createdAt,
    })
    .from(paymentIntents)
    .where(and(eq(paymentIntents.userId, auth.user.id), eq(paymentIntents.status, "pending")))
    .orderBy(desc(paymentIntents.createdAt))
    .limit(1);

  return NextResponse.json({
    ok: true,
    plan: user.plan,
    subscriptionStatus: user.subscriptionStatus,
    planRenewsAt: user.planRenewsAt,
    activeSubscription: subRows[0] ?? null,
    pendingCheckout: pendingRows[0] ?? null,
  });
}
