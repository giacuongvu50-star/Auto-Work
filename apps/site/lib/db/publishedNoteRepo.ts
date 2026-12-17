import { accountInProfile } from "@/lib/db/mediaAccountScope";
import { workspaceKey } from "@/lib/db/workspaceContext";
import { createHash } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { canExtensionPublish, CHANNEL_LABELS, idParserFor } from "@gravity/core";
import { validatePublishedNote } from "../../../../packages/core/src/publishing/schedule/published-note";
import type { TenantDb } from "./tenantDb";
import { contents, mediaAccounts, planTasks, profiles, publishRecords, publishJobs, tenantKv } from "./tenantSchema";
import { CollectionError } from "./collectionRepo";

/** 在现有发布记录表内幂等保存，档案核对和任务状态更新处于同一事务。 */
export async function capturePublishedNote(db: TenantDb, input: Record<string, unknown>) {
  if ([input.taskId, input.accountId, input.variantId, input.profileId].some(v => typeof v !== "string" || !v || v.length > 128)) throw new CollectionError(400, "作品读取参数不合法");
  return db.transaction(async tx => {
    const [active] = await tx.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).for("share");
    const profileId = active?.value;
    if (!profileId || profileId !== input.profileId) throw new CollectionError(409, "档案已切换，请重新读取作品");
    const [profile] = await tx.select().from(profiles).where(and(eq(profiles.id, profileId), isNull(profiles.deletedAt))).for("share");
    const [account] = await tx.select().from(mediaAccounts).where(and(eq(mediaAccounts.id, input.accountId as string), accountInProfile(profileId))).for("share");
    // 与插件回执一致，先锁发布任务再锁计划任务，避免相互等待。
    let recoveredJob;
    if (input.jobId !== undefined) {
      if (typeof input.jobId !== "string") throw new CollectionError(400, "发布任务不合法");
      [recoveredJob] = await tx.select().from(publishJobs).where(and(eq(publishJobs.id, input.jobId), eq(publishJobs.profileId, profileId))).for("update");
    }
    const [task] = await tx.select().from(planTasks).where(and(eq(planTasks.id, input.taskId as string), eq(planTasks.profileId, profileId))).for("update");
    // 渠道以**任务**为准(不是调用方传的),两侧不一致直接拒 —— 与 plugin 直发那条同款
    if (account && task && account.channel !== task.channel) throw new CollectionError(409, "账号与任务的渠道不一致");
    const channel = task?.channel;
    const label = channel ? CHANNEL_LABELS[channel] ?? channel : "该";
    // 表里没有该渠道 = 不支持插件读取作品(与发布那条同源:读取本身也要扩展在场)
    if (channel && !canExtensionPublish(channel)) throw new CollectionError(409, `「${label}」暂不支持从浏览器读取作品`);
    const parser = channel ? idParserFor(channel) : undefined;
    const expectedAccountId = parser?.account(account?.profileUrl ?? null) ?? null;
    if (!profile || !account || account.autoDisabled || !expectedAccountId || !task?.contentId || !["ready", "published"].includes(task.status)) throw new CollectionError(409, "档案、账号或已审核任务不可用");
    const [content] = await tx.select().from(contents).where(and(eq(contents.id, task.contentId), eq(contents.profileId, profileId))).for("share");
    /*
     * 先看这次读到的作品是不是**本任务已经登记过的那一篇**。
     *
     * 是的话,本次是「核对已有记录」而不是「登记新作品」—— 这时**标题不再参与认定身份**:
     * 文案可能发布后被改过,承载它的 variant 也可能因为「重新生成」而不复存在。身份由
     * 作品 ID + 账号证据成立(见 core 的 validatePublishedNote)。原先这里无条件按当前
     * variantId 取标题去卡,于是「用户发的是第 2 版、界面停在默认的第 1 版」必然 400。
     */
    const rawUrl = (input.evidence as { url?: unknown })?.url;
    const evidenceNoteId = typeof rawUrl === "string" ? parser!.content(rawUrl) : null;
    const existing = await tx.select().from(publishRecords).where(and(eq(publishRecords.taskId, task.id), eq(publishRecords.profileId, profileId))).orderBy(desc(publishRecords.publishedAt));
    const sameNote = evidenceNoteId ? existing.find(r => parser!.content(r.url) === evidenceNoteId) : undefined;
    if (sameNote && sameNote.deletedAt !== null) throw new CollectionError(409, "读取到的是同一任务上一次已删除的发布记录。请打开本次重新发布后的作品详情页，Gravity 会把新的平台作品 ID 关联回原任务");
    const rechecking = sameNote !== undefined;
    const title = content?.variants.find(v => v.id === input.variantId)?.title?.trim();
    // 登记新作品、或走发布任务恢复,都仍然要求这个 variant 存在
    if (!title && (!rechecking || input.jobId !== undefined)) throw new CollectionError(409, "内容方案已变化，请重新读取");
    const requestId = (input.evidence as { requestId?: unknown })?.requestId;
    if (typeof requestId !== "string" || requestId.length > 128) throw new CollectionError(400, "读取凭据不合法");
    let evidence;
    // 标题是唯一放宽的一项:服务端看不见浏览器里那条作品,标题对不对只能由用户在读取
    // 现场确认(2026-09-23)。身份、账号、链接形态照旧硬校验。
    // 例外:核对**已登记的同一篇**时更严 —— 带了 expectedNoteId,身份按作品 ID 认,标题根本不参与。
    try { evidence = validatePublishedNote(input.evidence, { requestId, channel: channel!, expectedAccountId, title: title ?? "", ...(rechecking ? { expectedNoteId: evidenceNoteId! } : {}) }, { requireTitle: input.titleConfirmed !== true }); }
    catch (error) { throw new CollectionError(400, error instanceof Error ? error.message : "作品核对失败"); }
    if (input.jobId !== undefined && !recoveredJob) throw new CollectionError(409, "发布任务不存在或不属于当前档案");
    const id = "capture_" + createHash("sha256").update(JSON.stringify([profileId, task.id, evidence.url])).digest("hex");
    const replacesRecordId = existing[0]?.id;
    const live = existing.filter(record => record.deletedAt === null);
    // 本轮是一次「读取现场确认替换」:把上一轮那条有效记录顶掉。这种情况下旧 job 属于上一轮,
    // 不认领它,也不算「关联不一致」(用户删掉原作品、在平台上手动重发,就是这个形状)。
    const supersedesRound = !sameNote && live.length > 0;
    // 本轮要挂的发布任务:只有它自称属于本轮(replacesRecordId 与本轮一致)才认领。
    const jobMatchesRound = recoveredJob?.payload.replacesRecordId === replacesRecordId;
    // 2026-09-23:作业校验挪到这里、并且只对**真要认领的**那个 job 生效。此前它挡在更前面,
    // 于是「自动发布过 → 用户删掉原作品 → 在平台上手动重发 → 读取新作品」会被误判成
    // 「发布任务仍在执行或与作品不一致」—— 而那个 job 属于上一轮,本来就不该被本轮认领。
    if (recoveredJob && jobMatchesRound) {
      const meta = recoveredJob.payload.extension;
      if (recoveredJob.taskId !== task.id || recoveredJob.accountId !== account.id || recoveredJob.payload.variantId !== input.variantId || recoveredJob.payload.title.trim() !== title || !meta || meta.expectedAccountId !== expectedAccountId || !["needs_action", "unknown", "reviewing", "published"].includes(meta.phase) || meta.noteUrl && parser!.content(meta.noteUrl) !== parser!.content(evidence.url)) throw new CollectionError(409, "发布任务仍在执行或与作品不一致，请等待任务结束后再读取");
    }
    if (sameNote) {
      if (input.replacesRecordId !== undefined && input.replacesRecordId !== sameNote.replacesRecordId) throw new CollectionError(409, "重发关联已变化，请刷新任务");
      if (sameNote.title !== evidence.title) await tx.update(publishRecords).set({ title: evidence.title }).where(eq(publishRecords.id, sameNote.id));
    } else {
      if (live.length) {
        // 2026-09-23:用户已经在浏览器里看着新作品,不必再回任务详情比对 URL。仍然要求显式
        // 确认,且必须指向他确认时看到的那条 —— 确认期间有效记录变了就挡住(乐观并发)。
        if (live.length !== 1 || live[0].id !== replacesRecordId) throw new CollectionError(409, "此任务的有效作品已变化，请重新读取");
        if (input.replacementConfirmed !== true || input.replacesRecordId !== live[0].id) throw new CollectionError(409, "此任务已有有效作品，请在读取时确认原作品已在平台删除");
        await tx.update(publishRecords).set({ deletedAt: Date.now(), deletionConfirmedBy: "user" }).where(eq(publishRecords.id, live[0].id));
      } else if (replacesRecordId ? input.replacesRecordId !== replacesRecordId : input.replacesRecordId !== undefined) {
        throw new CollectionError(409, "重发关联已变化，请刷新任务后重试");
      }
      // 不属于本轮、又确实有新一轮时才报不一致。sameNote(幂等重读)/ supersedesRound(替换)
      // 两种情况下旧 job 都不该被认领,但也不该拦着用户把链接读回来。
      if (recoveredJob && !jobMatchesRound && !supersedesRound) throw new CollectionError(409, "发布任务与重发关联不一致");
      await tx.insert(publishRecords).values({ id, profileId, taskId: task.id, accountId: account.id, channel: channel!, url: evidence.url, title: evidence.title, publishedAt: Date.now(), replacesRecordId: replacesRecordId ?? null, variantId: input.variantId as string }).onConflictDoNothing();
      // supersedesRound 时上面的 insert 已经换了新记录;旧 job 属于上一轮,既不认领也不改它。
    }
    if (recoveredJob && jobMatchesRound) await tx.update(publishJobs).set({ status: "published", publishRecordId: sameNote?.id ?? id, finishedAt: Date.now(), lastError: null, payload: { ...recoveredJob.payload, extension: { ...recoveredJob.payload.extension!, phase: "published", noteUrl: evidence.url, manualRecoveredAt: Date.now(), updatedAt: Date.now(), message: "已从浏览器核对手动发布的作品并保存链接" } } }).where(eq(publishJobs.id, recoveredJob.id));
    await tx.update(planTasks).set({ status: "published" }).where(eq(planTasks.id, task.id));
    return { url: evidence.url, message: "已从浏览器核对并保存作品链接" };
  });
}
