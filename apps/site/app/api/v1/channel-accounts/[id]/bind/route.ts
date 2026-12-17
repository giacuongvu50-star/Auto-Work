import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { withTenant } from "@/lib/db/tenantDb";
import { channelAccounts } from "@/lib/db/tenantSchema";
import { genId } from "@gravity/core";

export const runtime = "nodejs";

/** 27-D §12.2:POST /api/v1/channel-accounts/{id}/bind
 * PR-D2 v1 简化:不真接 OAuth,直接 upsert channel_accounts 状态
 *  + 写 fake access_token(mock 模式,v1 假装已授权)
 *
 * 真接 SDK 时改为:重定向到平台 OAuth → 回调拿 code → 换 access_token → 加密存
 * v1 body: { displayName, platformUserId, profileUrl?, avatarUrl?, scope? }
 *   → 直接在 channel_accounts 落 1 行 active 状态
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const user = auth.user;
  const { id: accountId } = await ctx.params;

  let body: {
    displayName?: string;
    platformUserId?: string;
    profileUrl?: string;
    avatarUrl?: string;
    scope?: string;
  };
  try {
    body = (await req.json()) as typeof body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "请求体须为 JSON 对象" }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  if (typeof body.displayName !== "string" || !body.displayName.trim() || typeof body.platformUserId !== "string" || !body.platformUserId.trim()) {
    return NextResponse.json({ error: "displayName / platformUserId 必填" }, { status: 400 });
  }

  // v1 简化:直接 upsert(若已存在则更新 displayName/profileUrl/avatarUrl;不存在则插)
  // 实际生产:不传 id 走 create 路径,这里借 id 走 upsert 方便 PR-D2 测试
  const now = Date.now();
  const fakeToken = `mock_token_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const fakeRefresh = `mock_refresh_${now}`;

  await withTenant(user.id, async (tx) => {
    const existing = await tx
      .select()
      .from(channelAccounts)
      .where(eq(channelAccounts.id, accountId))
      .limit(1);
    if (existing.length > 0) {
      // 已有 → 更新 display / platform / avatar / scope / status(active)
      await tx
        .update(channelAccounts)
        .set({
          displayName: body.displayName!,
          platformUserId: body.platformUserId!,
          profileUrl: body.profileUrl ?? null,
          avatarUrl: body.avatarUrl ?? null,
          scope: body.scope ?? null,
          status: "active",
          accessTokenEncrypted: fakeToken,    // v1 mock 模式,真接 SDK 时走 safeStorage
          refreshTokenEncrypted: fakeRefresh,
          tokenExpiresAt: now + 2 * 60 * 60 * 1000,  // mock 占位;真接 SDK 后按渠道 token 有效期设置(见 docs/27 §6.1)
          consecutiveFailures: 0,
          autoDisabled: false,
          updatedAt: now,
        })
        .where(eq(channelAccounts.id, accountId));
    } else {
      // 不存在 → create(v1 mock 模式不接 channel_accounts 接口,直接插)
      // 真实流程:UI 在 Settings → 渠道绑定页先创建 id(POST /api/v1/channel-accounts),再调 OAuth
      // 本端点用 id 直接 upsert 是 v1 简化
      await tx.insert(channelAccounts).values({
        id: accountId,
        tenantId: user.id,
        profileId: "default",                  // v1 mock 占位,真流程由前端选档案
        channel: "douyin",                     // v1 mock 模式绑抖音做演示
        platformUserId: body.platformUserId!,
        displayName: body.displayName!,
        profileUrl: body.profileUrl ?? null,
        avatarUrl: body.avatarUrl ?? null,
        accessTokenEncrypted: fakeToken,
        refreshTokenEncrypted: fakeRefresh,
        tokenExpiresAt: now + 2 * 60 * 60 * 1000,
        scope: body.scope ?? null,
        status: "active",
        consecutiveFailures: 0,
        autoDisabled: false,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  return NextResponse.json({ ok: true, accountId, mode: "mock" });
}
