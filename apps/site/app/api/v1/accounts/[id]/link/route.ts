import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { TASK_BUSY_PUBLISH_STATES } from "@gravity/core";
import { requireAuth } from "@/lib/api/requireAuth";
import { jsonError, readJson } from "@/lib/api/helpers";
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { activeProfileId } from "@/lib/db/activeProfile";
import { mediaAccounts, mediaAccountLinks, profiles, publishJobs } from "@/lib/db/tenantSchema";
export const runtime = "nodejs";
type Params = { params: Promise<{ id: string }> };

async function change(req: Request, { params }: Params, detach: boolean) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const body = detach ? {} : await readJson(req);
  if (!body || (body.isDefault !== undefined && typeof body.isDefault !== "boolean")) return jsonError("关联设置不合法");
  return withRequestTenant(req, auth.user.id, db => db.transaction(async tx => {
    const profileId = await activeProfileId(tx);
    if (!profileId) return jsonError("没有活跃档案");
    // 同档案默认账号调整串行；账号锁与发布/采集共用，解除前检查未完成任务。
    await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, profileId)).for("update");
    const [account] = await tx.select().from(mediaAccounts).where(eq(mediaAccounts.id, id)).for("update");
    if (!account) return jsonError("账号不存在", 404);
    if (detach) {
      const [busy] = await tx.select({ id: publishJobs.id }).from(publishJobs).where(and(eq(publishJobs.profileId, profileId), eq(publishJobs.accountId, id), inArray(publishJobs.status, TASK_BUSY_PUBLISH_STATES))).limit(1);
      if (busy) return jsonError("该账号还有未完成的发布任务，请先到发布台账处理后再解除关联", 409);
    }
    const isDefault = !detach && body.isDefault === true;
    if (isDefault) {
      const peers = await tx.select({ id: mediaAccounts.id }).from(mediaAccounts).where(eq(mediaAccounts.channel, account.channel));
      await tx.update(mediaAccountLinks).set({ isDefault: false }).where(and(eq(mediaAccountLinks.profileId, profileId), inArray(mediaAccountLinks.accountId, peers.map(p => p.id))));
    }
    const row = { id: JSON.stringify([profileId, id]), profileId, accountId: id, isDefault, detached: detach };
    await tx.insert(mediaAccountLinks).values(row).onConflictDoUpdate({ target: [mediaAccountLinks.profileId, mediaAccountLinks.accountId], set: { isDefault, detached: detach } });
    return NextResponse.json({ ok: true });
  }));
}
export function PUT(req: Request, params: Params) { return change(req, params, false); }
export function DELETE(req: Request, params: Params) { return change(req, params, true); }
