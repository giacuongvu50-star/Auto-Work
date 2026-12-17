import { accountInProfile } from "@/lib/db/mediaAccountScope";
import { withRequestTenant } from "@/lib/db/workspaceContext";
import { idParserFor, validateCreatorOverview } from "@gravity/core";
import { and, asc, eq, ne } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { accountStatSnapshots, mediaAccounts, mediaAccountLinks, publishJobs, publishRecords } from "@/lib/db/tenantSchema";
import type { MediaAccount } from "@gravity/core";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** 更新媒体账号(对应 updateMediaAccount)—— 跨档案保护 */
export async function PATCH(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id } = await params;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const patch = body as Partial<MediaAccount> | undefined;
  if (!patch) return jsonError("请求体不合法");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const row = (
      await db
        // channel 也要取:周期快照的账号比对要按**该账号自己的渠道**选解析器
        .select({ profileId: mediaAccounts.profileId, profileUrl: mediaAccounts.profileUrl, channel: mediaAccounts.channel })
        .from(mediaAccounts)
        .where(eq(mediaAccounts.id, id))
        .limit(1)
    )[0];
    if (!row) return jsonError("账号不存在", 404);

    // 当前档案必须显式关联；连接元数据在同一租户内共享。
    const activeId = await activeProfileId(db);
    if (!activeId || !(await db.select({ id: mediaAccounts.id }).from(mediaAccounts).where(and(eq(mediaAccounts.id, id), accountInProfile(activeId)))).length) return jsonError("账号不存在", 404);
    const set: Partial<typeof mediaAccounts.$inferInsert> = {};
    if (patch.displayName !== undefined) set.displayName = patch.displayName;
    if (patch.profileUrl !== undefined) set.profileUrl = patch.profileUrl;
    if (patch.lastHealthCheckAt !== undefined) set.lastHealthCheckAt = patch.lastHealthCheckAt;
    if (patch.consentAt !== undefined) set.consentAt = patch.consentAt;
    if (patch.consentVersion !== undefined) set.consentVersion = patch.consentVersion;
    if (patch.consecutiveFailures !== undefined) set.consecutiveFailures = patch.consecutiveFailures;
    if (patch.autoDisabled !== undefined) set.autoDisabled = patch.autoDisabled;
    // 评审 §3 段:账号级数据快照(刷新数据时由桌面端读 playwright 写回)
    if (patch.followerCount !== undefined) set.followerCount = patch.followerCount;
    if (patch.followingCount !== undefined) set.followingCount = patch.followingCount;
    if (patch.noteCount !== undefined) set.noteCount = patch.noteCount;
    if (patch.totalLikes !== undefined) set.totalLikes = patch.totalLikes;
    if (patch.lastStatsSyncAt !== undefined) set.lastStatsSyncAt = patch.lastStatsSyncAt;
    if (patch.creatorOverview !== undefined) {
      try {
        const overview=validateCreatorOverview(patch.creatorOverview);
        // 用**该账号自己渠道**的解析器核对 —— 原先写死 `xhsId`,对知乎账号它返回 null,
        // 于是知乎的周期快照永远过不了这道比对,被 400 拒在门外
        // (表现:桌面端读到了数据、却怎么也存不进去,面板一直是「尚未采集」)。
        if(overview.sourceAccountId!==idParserFor(row.channel)?.account(row.profileUrl) || patch.profileUrl!==undefined && patch.profileUrl!==row.profileUrl) return jsonError("总体数据账号与已绑定主页不一致");
        set.creatorOverview=overview;
      } catch(error) { return jsonError(error instanceof Error ? error.message : "总体快照不合法"); }
    }
    if (Object.keys(set).length === 0) return NextResponse.json({ ok: true });

    await db.update(mediaAccounts).set(set).where(eq(mediaAccounts.id, id));

    /**
     * 顺带把这次刷新**追加成一条历史快照**(docs/46 §6)。
     *
     * 写在这里而不是调用方:账号数据有两条刷新路径(插件路径直接打这个 PATCH、
     * playwright 路径经 repo 也打这个 PATCH)—— 写在这一处才两条都盖住,
     * 分别写必然漏一条,而漏掉的那条表现是「某个渠道的账号永远画不出趋势」。
     *
     * 判据是 `lastStatsSyncAt`:它只在"真的读了一次"时出现。只改名字、只签同意书
     * 的 PATCH 不该留下快照(那会在曲线上插一个与采集无关的点)。
     */
    // `!= null` 而不是 `!== undefined`:显式传 null 是「清掉上次同步时间」,
    // 那不是一次采集,不该在曲线上留点(而且 captured_at 是 NOT NULL)
    const capturedAt = patch.lastStatsSyncAt;
    if (capturedAt != null) {
      await db.insert(accountStatSnapshots).values({
        id: `snap_${id}_${capturedAt}`,
        accountId: id,
        profileId: activeId,
        capturedAt,
        followerCount: patch.followerCount ?? null,
        followingCount: patch.followingCount ?? null,
        noteCount: patch.noteCount ?? null,
        totalLikes: patch.totalLikes ?? null,
      // id 按 账号+时刻 派生 → 同一时刻重复 PATCH 不会插出两行(幂等重试很常见)
      }).onConflictDoNothing();
    }
    return NextResponse.json({ ok: true });
  });
}

/** 账号级数据的历史快照(升序);账号趋势图用,见 docs/46 §6 */
export async function GET(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id } = await params;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const activeId = await activeProfileId(db);
    if (!activeId || !(await db.select({ id: mediaAccounts.id }).from(mediaAccounts).where(and(eq(mediaAccounts.id, id), accountInProfile(activeId)))).length) return jsonError("账号不存在", 404);
    const rows = await db
      .select()
      .from(accountStatSnapshots)
      .where(eq(accountStatSnapshots.accountId, id))
      .orderBy(asc(accountStatSnapshots.capturedAt));
    return NextResponse.json({ snapshots: rows });
  });
}

/** 真删媒体账号元数据(已停用后用户确认才用,不可恢复)。
 *  跨档案保护同 PATCH:用 404 而不是 403,不向调用方泄露「这个 id 确实存在,只是不属于你」。
 *  cookie 文件不在服务端(§3.10 数据例外,只在客户端),由渲染层在成功后调主进程 rm。 */
export async function DELETE(_req: Request, { params }: Params) {
  const auth = await requireAuth(_req);
  if ("response" in auth) return auth.response;
  const { id } = await params;

  return withRequestTenant(_req, auth.user.id, connection => connection.transaction(async (db) => {
    const row = (
      await db
        .select({ profileId: mediaAccounts.profileId })
        .from(mediaAccounts)
        .where(eq(mediaAccounts.id, id)).for("update")
        .limit(1)
    )[0];
    if (!row) return jsonError("账号不存在", 404);

    const activeId = await activeProfileId(db);
    if (row.profileId !== activeId) return jsonError("账号不存在", 404);

    const [shared] = await db.select().from(mediaAccountLinks).where(and(eq(mediaAccountLinks.accountId, id), eq(mediaAccountLinks.detached, false), ne(mediaAccountLinks.profileId, activeId!))).limit(1);
    const [job] = await db.select({ id: publishJobs.id }).from(publishJobs).where(eq(publishJobs.accountId, id)).limit(1);
    const [record] = await db.select({ id: publishRecords.id }).from(publishRecords).where(eq(publishRecords.accountId, id)).limit(1);
    if (shared || job || record) return jsonError("账号仍有关联档案或发布记录，请使用解除关联保留连接与历史", 409);
    await db.delete(mediaAccountLinks).where(eq(mediaAccountLinks.accountId, id));
    await db.delete(mediaAccounts).where(eq(mediaAccounts.id, id));
    return NextResponse.json({ ok: true });
  }));
}