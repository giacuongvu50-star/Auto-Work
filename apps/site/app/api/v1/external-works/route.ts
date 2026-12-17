import { accountInProfile } from "@/lib/db/mediaAccountScope";
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { randomUUID } from "node:crypto";
import { CHANNEL_LABELS, idParserFor, normalizeExternalWork, type Channel } from "@gravity/core";
import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { profiles, mediaAccounts, publishRecords } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 登记四个渠道已发布的旧作品，不创建计划任务，也不把导入时间当发布时间。 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const body = await readJson(req);
  const accountId = body?.accountId;
  const works = body?.works;
  if (body?.ownershipConfirmed !== true) return jsonError("请确认这些作品属于所选账号", 400);
  if (typeof accountId !== "string" || !Array.isArray(works) || works.length < 1 || works.length > 100) {
    return jsonError("请选择媒体账号并提交 1 至 100 条作品", 400);
  }

  return withRequestTenant(req, auth.user.id, async (db) => db.transaction(async (tx) => {
    const profileId = await activeProfileId(tx);
    if (!profileId) return jsonError("没有活跃档案", 409);
    await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, profileId)).for("share");
    const [account] = await tx.select().from(mediaAccounts).where(and(eq(mediaAccounts.id, accountId), accountInProfile(profileId)));
    if (!account) return jsonError("媒体账号不属于当前档案", 404);
    const channel = account.channel as Channel;
    const ownId = idParserFor(channel)?.account(account.profileUrl) ?? null;
    if (!ownId) return jsonError(`请先确认并保存本人${CHANNEL_LABELS[channel]}主页链接`, 409);
    const parsed: { noteId: string; url: string; authorId: string | null; title: string | null }[] = [];
    for (const value of works) {
      if (!value || typeof value.url !== "string") return jsonError("作品链接不合法", 400);
      const work = normalizeExternalWork(channel, value.url);
      if (!work) return jsonError(`请使用完整的${CHANNEL_LABELS[channel]}作品链接`, 400);
      parsed.push({ ...work, title: typeof value.title === "string" ? value.title.trim().slice(0, 200) || null : null });
    }
    for (const work of parsed) {
      if (work.authorId && work.authorId !== ownId) return jsonError("作品链接中的作者与所选账号不一致", 409);
    }
    const existing = await tx.select().from(publishRecords).where(and(eq(publishRecords.profileId, profileId), eq(publishRecords.channel, channel), isNull(publishRecords.deletedAt)));
    const conflicts = existing.find(record => record.accountId && record.accountId !== accountId && parsed.some(work => normalizeExternalWork(channel, record.url)?.noteId === work.noteId));
    if (conflicts) return jsonError(`已有作品属于另一个${CHANNEL_LABELS[channel]}账号`, 409);
    const seen = new Set<string>();
    let imported = 0;
    let skipped = 0;
    for (const work of parsed) {
      if (seen.has(work.noteId)) { skipped++; continue; }
      seen.add(work.noteId);
      const match = existing.find(r => normalizeExternalWork(channel, r.url)?.noteId === work.noteId);
      if (match) {
        if (!match.accountId) await tx.update(publishRecords).set({ accountId, platformNoteId: work.noteId }).where(eq(publishRecords.id, match.id));
        skipped++;
        continue;
      }
      const inserted = await tx.insert(publishRecords).values({
        id: `pub_${randomUUID()}`, taskId: `external:${accountId}:${work.noteId}`,
        profileId, accountId, channel, url: work.url,
        source: "external", title: work.title, platformNoteId: work.noteId,
        publishedAt: Date.now(),
      }).onConflictDoNothing().returning({ id: publishRecords.id });
      if (inserted.length) imported++; else skipped++;
    }
    return NextResponse.json({ imported, skipped });
  }));
}
