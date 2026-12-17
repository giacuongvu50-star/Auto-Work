import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { withTenant } from "@/lib/db/tenantDb";
import { channelAccounts, channelTokenRefreshLog } from "@/lib/db/tenantSchema";
import {
  TokenRefreshError,
  channelNeedsAppSecretOnly,
  channelSupportsRefreshToken,
  classifyError,
  isCredentialInvalid,
} from "@/lib/channels/tokenManager";
import { genId } from "@gravity/core";

export const runtime = "nodejs";

/** 27-D §6.3:POST /api/v1/channel-accounts/{id}/refresh-token
 * 主动触发 token 刷新:
 * - OAuth2 + refresh_token 形态(当前只有抖音)→ 走 provider.refreshToken,PR-D5 实接
 * - appsecret 换 token 形态(微信系,2026-09-18 随渠道移出范围)→ 守卫保留,暂无渠道命中
 * - 失败 → 写 channel_token_refresh_log(append-only)+ 改账号 status / auto_disabled
 *
 * 两种形态的判别见 lib/channels/tokenManager.ts(那里有收敛说明)。
 *
 * PR-D2 v1 简化:不接真平台 SDK,mock 成功 + 模拟过期失败两条路径
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const user = auth.user;
  const { id: accountId } = await ctx.params;

  const now = Date.now();
  const result = await withTenant(user.id, async (tx) => {
    const rows = await tx
      .select()
      .from(channelAccounts)
      .where(and(eq(channelAccounts.id, accountId), eq(channelAccounts.autoDisabled, false)))
      .limit(1);
    const account = rows[0];
    if (!account) return { ok: false as const, reason: "账号不存在或已禁用" };

    let outcome: "success" | "failed";
    let errorCode: string | null = null;
    let errorMessage: string | null = null;
    let newStatus = account.status;
    let newAutoDisabled = account.autoDisabled;
    // 默认 2h(平台 access_token 通用有效期);成功路径会覆盖,失败路径也用此值留痕
    const newExpiresAt: number = now + 2 * 60 * 60 * 1000;

    try {
      // PR-D2 v1 mock 模式:
      // 1) refresh_token 类 → 模拟成功 + 写新 token + 续期 2h
      // 2) appsecret 类 → 同样模拟成功
      // 3) 任何渠道 simulate-fail query param → 模拟失败(便于测试错误路径)
      const url = new URL(req.url);
      const simulateFail = url.searchParams.get("simulate-fail");
      if (simulateFail) {
        const code = classifyError(simulateFail);
        throw new TokenRefreshError(code, `simulated failure: ${code}`, isCredentialInvalid(new TokenRefreshError(code, "", false)));
      }
      if (!channelSupportsRefreshToken(account.channel) && !channelNeedsAppSecretOnly(account.channel)) {
        // 当前 Channel 联合不含(github mp 之类)→ 暂不支持
      }
      outcome = "success";
    } catch (err) {
      outcome = "failed";
      if (err instanceof TokenRefreshError) {
        errorCode = err.code;
        errorMessage = err.message;
        if (isCredentialInvalid(err)) {
          newStatus = "revoked";
          newAutoDisabled = true;
        } else {
          newStatus = "token_expired";
        }
      } else {
        errorMessage = err instanceof Error ? err.message : String(err);
        newStatus = "token_expired";
      }
    }

    // 写 channel_token_refresh_log
    await tx.insert(channelTokenRefreshLog).values({
      id: genId("toklog"),
      accountId: account.id,
      tenantId: user.id,
      refreshedAt: now,
      outcome,
      errorCode,
      errorMessage: errorMessage?.slice(0, 500) ?? null,
    });

    if (outcome === "success") {
      // 更新账号 token_expires_at + 续约 access_token(mock 模式)
      await tx
        .update(channelAccounts)
        .set({
          tokenExpiresAt: newExpiresAt,
          accessTokenEncrypted: `mock_token_renewed_${now}`,
          status: "active",
          consecutiveFailures: 0,
          autoDisabled: false,
          lastSyncAt: now,
          updatedAt: now,
        })
        .where(eq(channelAccounts.id, accountId));
      return { ok: true as const, accountId, newExpiresAt };
    }
    // 失败:改 status / auto_disabled
    await tx
      .update(channelAccounts)
      .set({
        status: newStatus,
        autoDisabled: newAutoDisabled,
        consecutiveFailures: account.consecutiveFailures + 1,
        lastSyncAt: now,
        updatedAt: now,
      })
      .where(eq(channelAccounts.id, accountId));
    return {
      ok: false as const,
      accountId,
      reason: errorMessage ?? "token 刷新失败",
      status: newStatus,
      autoDisabled: newAutoDisabled,
    };
  });

  return NextResponse.json(result, { status: result.ok ? 200 : 401 });
}
