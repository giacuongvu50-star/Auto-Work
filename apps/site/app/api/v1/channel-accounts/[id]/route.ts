import { withRequestTenant } from "@/lib/db/workspaceContext";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { channelAccounts } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 27-D §12.2:DELETE /api/v1/channel-accounts/{id} — 解绑(软删:auto_disabled=true) */
export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id: accountId } = await ctx.params;

  const result = await withRequestTenant(req, auth.user.id, async (tx) => {
    const rows = await tx
      .select()
      .from(channelAccounts)
      .where(eq(channelAccounts.id, accountId))
      .limit(1);
    const account = rows[0];
    if (!account) return { ok: false as const, reason: "账号不存在" };
    if (account.autoDisabled) return { ok: true as const, alreadyDisabled: true };

    // 软删:auto_disabled=true + 清空 token(避免泄露)+ 清 follower/contentCount
    await tx
      .update(channelAccounts)
      .set({
        autoDisabled: true,
        status: "disabled",
        accessTokenEncrypted: null,
        refreshTokenEncrypted: null,
        tokenExpiresAt: null,
        // 历史数据保留(不解绑 publish_records / metric_entries;只是账号不可用)
        updatedAt: Date.now(),
      })
      .where(eq(channelAccounts.id, accountId));
    return { ok: true as const, alreadyDisabled: false };
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.reason }, { status: 404 });
  }
  return NextResponse.json({
    ok: true,
    accountId,
    autoDisabled: true,
    alreadyDisabled: "alreadyDisabled" in result && result.alreadyDisabled,
  });
}
