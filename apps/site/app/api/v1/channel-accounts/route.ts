import { withRequestTenant } from "@/lib/db/workspaceContext";
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { channelAccounts, type Channel } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 27-D §12.2:GET /api/v1/channel-accounts
 * Query: profileId(必填)、channel(可选)
 * 列出当前档案绑定的渠道账号(走 withTenant 租户 schema)
 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const url = new URL(req.url);
  const profileId = url.searchParams.get("profileId");
  if (!profileId) {
    return NextResponse.json({ error: "profileId 必填" }, { status: 400 });
  }
  const channel = url.searchParams.get("channel") as Channel | null;

  const rows = await withRequestTenant(req, auth.user.id, async (tx) => {
    return await tx
      .select({
        id: channelAccounts.id,
        profileId: channelAccounts.profileId,
        channel: channelAccounts.channel,
        platformUserId: channelAccounts.platformUserId,
        displayName: channelAccounts.displayName,
        profileUrl: channelAccounts.profileUrl,
        avatarUrl: channelAccounts.avatarUrl,
        status: channelAccounts.status,
        lastSyncAt: channelAccounts.lastSyncAt,
        followerCount: channelAccounts.followerCount,
        contentCount: channelAccounts.contentCount,
        totalEngagement: channelAccounts.totalEngagement,
        autoDisabled: channelAccounts.autoDisabled,
        createdAt: channelAccounts.createdAt,
      })
      .from(channelAccounts)
      .where(
        channel
          ? and(
              eq(channelAccounts.profileId, profileId),
              eq(channelAccounts.channel, channel),
            )
          : eq(channelAccounts.profileId, profileId),
      );
  });

  return NextResponse.json({ ok: true, count: rows.length, items: rows });
}
