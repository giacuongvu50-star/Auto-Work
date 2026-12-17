import { accountInProfile } from "@/lib/db/mediaAccountScope";
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { guardCreate, withCreationQuota } from "@/lib/billing/entitlements";
import { mediaAccounts, mediaAccountLinks } from "@/lib/db/tenantSchema";
import type { Channel, MediaAccount } from "@gravity/core";

export const runtime = "nodejs";

/** 当前档案的媒体账号列表(对应 listMediaAccounts) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ accounts: [] });
    const accounts = await db
      .select()
      .from(mediaAccounts)
      .where(new URL(req.url).searchParams.get("scope") === "all" ? undefined : accountInProfile(profileId))
      .orderBy(desc(mediaAccounts.createdAt));
    const links = await db.select().from(mediaAccountLinks).where(eq(mediaAccountLinks.profileId, profileId));
    return NextResponse.json({ accounts: accounts.map(account => {
      const link = links.find(link => link.accountId === account.id);
      return { ...account, profileId, linkedToProfile: link ? !link.detached : account.profileId === profileId, isDefault: link?.isDefault ?? false };
    }) });
  });
}

/** 新增媒体账号(对应 addMediaAccount)—— 元数据上云;cookie 留客户端本地(§3.10) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const a = body as Partial<MediaAccount> | undefined;
  if (
    !a ||
    typeof a.id !== "string" ||
    typeof a.channel !== "string" ||
    typeof a.displayName !== "string" ||
    typeof a.consecutiveFailures !== "number" ||
    typeof a.autoDisabled !== "boolean"
  ) {
    return jsonError("账号数据不合法");
  }

  return withRequestTenant(req, auth.user.id, connection => withCreationQuota(connection, auth.user.id, "maxAccounts", async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("没有活跃档案");
    const row: typeof mediaAccounts.$inferInsert = {
      id: a.id as string,
      profileId,
      channel: a.channel as Channel,
      displayName: a.displayName as string,
      profileUrl: a.profileUrl ?? null,
      lastHealthCheckAt: a.lastHealthCheckAt ?? null,
      consentAt: a.consentAt ?? null,
      consentVersion: a.consentVersion ?? null,
      consecutiveFailures: a.consecutiveFailures,
      autoDisabled: a.autoDisabled,
      createdAt: a.createdAt ?? Date.now(),
    };
    // **只在新增时**查上限:插入是 onConflictDoNothing,重复提交同一个账号是 no-op ——
    // 对 no-op 报「已达上限」是误伤(用户没想新增,只是重试而已)。
    const existing = await db
      .select()
      .from(mediaAccounts)
      .where(eq(mediaAccounts.id, row.id))
      .limit(1);
    if (existing.length > 0) {
      if (!(await db.select().from(mediaAccounts).where(and(eq(mediaAccounts.id, row.id), accountInProfile(profileId)))).length) return jsonError("请从已有账号中关联", 409);
      return NextResponse.json({ account: existing[0] });
    }
    const denied = await guardCreate({ userId: auth.user.id, db, field: "maxAccounts" });
    if (denied) return denied;
    await db.insert(mediaAccounts).values(row).onConflictDoNothing();
    return NextResponse.json({ account: row });
  }));
}
