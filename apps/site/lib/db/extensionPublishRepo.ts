import { accountInProfile } from "@/lib/db/mediaAccountScope";
import { workspaceKey } from "@/lib/db/workspaceContext";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { canExtensionPublish, canPublishTransition, CHANNEL_LABELS, extensionPublishInactivityMs, idParserFor, PUBLISH_LABELS, validatePublishPayload, type PublishJob, type PublishPhase } from "@gravity/core";
// core 的 registry 不在包入口的导出面里(桌面端走 `@gravity/core/platforms/registry` 子路径,
// 服务端这边没有那条映射)—— 与本目录其它文件一样按相对路径引内部模块
import { hasCapability } from "../../../../packages/core/src/platforms/registry";
import { lockCreationQuota, assertCanCreate, EntitlementExceededError } from "@/lib/billing/entitlements";
import type { TenantDb } from "./tenantDb";
import type { Channel } from "@gravity/core";
import { mediaAccounts, planTasks, profiles, publishJobs, publishRecords, tenantKv } from "./tenantSchema";
import { CollectionError } from "./collectionRepo";

/**
 * 插件直发(**第三条**发布入口,与 publish-jobs / publishes 互不经过对方)。
 *
 * `userId` 用于查档位权益(每月发布上限)。可选是为了不破坏既有测试构造的调用形态;
 * **真实路径**(app/api/v1/extension-publish/route.ts)必须传,否则这一次创建不受上限约束。
 */
export async function extensionPublish(db: TenantDb, body: Record<string, unknown>, userId?: string) {
  return db.transaction(async tx => {
    if (userId && body.action === "create") await lockCreationQuota(tx, userId, "monthlyPublishLimit");
    const [active] = await tx.select().from(tenantKv).where(eq(tenantKv.key, workspaceKey("active_profile_id"))).for("share");
    const profileId = active?.value;
    if (!profileId) throw new CollectionError(409, "请先选择档案");
    const [profile] = await tx.select().from(profiles).where(and(eq(profiles.id, profileId), isNull(profiles.deletedAt))).for("share");
    if (!profile) throw new CollectionError(409, "档案不存在或已归档");
    if (body.action === "create") {
      if (typeof body.taskId !== "string" || typeof body.accountId !== "string") throw new CollectionError(400, "任务参数不合法");
      const [account] = await tx.select().from(mediaAccounts).where(and(eq(mediaAccounts.id, body.accountId), accountInProfile(profileId))).for("update");
      const [task] = await tx.select().from(planTasks).where(and(eq(planTasks.id, body.taskId), eq(planTasks.profileId, profileId))).for("update");
      if (!account || !task) throw new CollectionError(404, "账号或任务不属于当前档案");
      // **渠道要先定下来再校验内容** —— 标题上限、是否必须配图这些规则各渠道不同,
      // 先校验等于拿一套不知道是谁的规则去判(原先写死小红书,知乎长文 21 字就被 400)。
      // 渠道以**任务**为准(不是调用方传的),两侧不一致直接拒。
      if (account.channel !== task.channel) throw new CollectionError(409, "账号与任务的渠道不一致");
      const channel = task.channel;
      const label = CHANNEL_LABELS[channel] ?? channel;
      if (!canExtensionPublish(channel)) throw new CollectionError(409, `「${label}」暂不支持通过插件直接发布`);
      let payload;
      try { payload = validatePublishPayload(body.payload, channel); } catch (error) { throw new CollectionError(400, error instanceof Error ? error.message : "发布内容不合法"); }
      const expectedAccountId = idParserFor(channel)?.account(account.profileUrl) ?? null;
      if (!expectedAccountId || account.autoDisabled) throw new CollectionError(409, `请选择可用的${label}账号并填写标准主页链接`);
      if (!["ready", "published"].includes(task.status)) throw new CollectionError(409, "内容尚未审核通过");
      const history = await tx.select().from(publishRecords).where(and(eq(publishRecords.taskId, task.id), eq(publishRecords.profileId, profileId))).orderBy(desc(publishRecords.publishedAt));
      if (history.some(record => record.deletedAt === null)) throw new CollectionError(409, "此任务仍有关联的有效作品；请先在平台删除原作品，再在 Gravity 确认删除");
      const replacesRecordId = history[0]?.id;
      if (replacesRecordId ? body.replacesRecordId !== replacesRecordId : body.replacesRecordId !== undefined) throw new CollectionError(409, "重发关联已变化，请刷新任务后重试");
      const retryOfJobId = body.retryOfJobId;
      if (retryOfJobId !== undefined && (channel !== "douyin" || typeof retryOfJobId !== "string" || !retryOfJobId.startsWith("extpub_"))) throw new CollectionError(400, "重发参数不合法");
      const originalId = "extpub_" + createHash("sha256").update(JSON.stringify([profileId, account.id, task.id, payload, replacesRecordId ?? null])).digest("hex");
      const id = retryOfJobId ? "extpub_" + createHash("sha256").update(JSON.stringify([originalId, retryOfJobId])).digest("hex") : originalId;
      const [existing] = await tx.select().from(publishJobs).where(eq(publishJobs.id, id)).for("update");
      if (existing) {
        const previous = existing.payload.extension!;
        if (body.resume === true && !previous.submittedAt && (previous.phase === "needs_action" || Date.now() - previous.updatedAt > extensionPublishInactivityMs(existing.payload))) {
          const [job] = await tx.update(publishJobs).set({ status: "uploading", attemptCount: existing.attemptCount + 1, lastError: null, payload: { ...existing.payload, extension: { ...previous, executionId: randomUUID(), phase: "preparing", message: "正在准备", updatedAt: Date.now() } } }).where(eq(publishJobs.id, existing.id)).returning();
          return { job, created: true };
        }
        return { job: existing, created: false };
      }
      const taskJobs = await tx.select().from(publishJobs).where(and(eq(publishJobs.taskId, task.id), eq(publishJobs.profileId, profileId)));
      if (retryOfJobId) {
        const previous = taskJobs.find(j => j.id === retryOfJobId);
        if (!previous || previous.id !== originalId || previous.accountId !== account.id || previous.payload.replacesRecordId !== replacesRecordId || previous.payload.extension?.phase !== "unknown" || !previous.payload.extension.submittedAt || previous.publishRecordId) {
          throw new CollectionError(409, "原发布任务不符合重发条件，请先核对平台结果");
        }
        if (taskJobs.some(j => j.payload.extension && j.id !== previous.id && j.payload.replacesRecordId === replacesRecordId)) throw new CollectionError(409, "此作品已有另一条发布任务，请先核对结果");
      } else if (taskJobs.some(j => j.payload.extension && j.payload.replacesRecordId === replacesRecordId)) throw new CollectionError(409, "同一作品已有发布任务，请核对或继续该任务，不能重复提交");
      const siblings = await tx.select().from(publishJobs).where(and(eq(publishJobs.accountId, account.id), eq(publishJobs.profileId, profileId)));
      // 扩展任务在 unknown(已提交但结果未回报)阶段不阻塞新建:用户已被告知不会自动重发,
      // 也随时可以在「自动发布队列」点「核对结果」收尾;阻塞反而导致一次扩展断连就让账号永久停摆。
      // 真正占线的只有 preparing / uploading / submitting 三个仍在写状态的阶段。
      if (siblings.some(j => j.payload.extension ? ["preparing", "uploading", "submitting"].includes(j.payload.extension.phase) : ["queued", "uploading"].includes(j.status))) throw new CollectionError(409, "该账号还有未完成的发布任务，请先等待当前任务结束");
      // 每月发布上限。放在这儿(而不是函数入口)是因为:上面的 `existing` 分支是**幂等重入**
      // ——用户重试同一个任务不该被上限拦住;只有真正走到这一步才是新增。
      // 计数口径就是 publishJobs.createdAt,与这次创建同一张表,不存在「排了不算」。
      if (userId) {
        try {
          await assertCanCreate({ userId, db: tx, field: "monthlyPublishLimit" });
        } catch (error) {
          if (error instanceof EntitlementExceededError) {
            throw new CollectionError(403, error.message);
          }
          throw error;
        }
      }
      const now = Date.now();
      const job: PublishJob = { id, taskId: task.id, profileId, accountId: account.id, channel, status: "uploading", scheduledAt: now, startedAt: now, finishedAt: null, attemptCount: 1, lastError: null, publishRecordId: null, createdAt: now, payload: { ...payload, ...(replacesRecordId ? { replacesRecordId } : {}), extension: { executionId: randomUUID(), expectedAccountId, phase: "preparing", updatedAt: now, message: PUBLISH_LABELS.preparing } } };
      await tx.insert(publishJobs).values(job);
      return { job, created: true };
    }
    if (body.action === "dispatch") {
      if (typeof body.jobId !== "string") throw new CollectionError(400, "缺少发布任务");
      const job = await claimQueuedJobForExtension(tx, {
        jobId: body.jobId,
        profileId,
        allowed: (channel) => hasCapability(channel, "autoPublishExtension"),
      });
      return { job, created: false };
    }
    if (typeof body.jobId !== "string") throw new CollectionError(400, "缺少发布任务");
    const [job] = await tx.select().from(publishJobs).where(and(eq(publishJobs.id, body.jobId), eq(publishJobs.profileId, profileId))).for("update");
    // 调度器在认领前读取素材与协议要求；此时还没有执行凭证。
    if (body.action === "get" && job?.status === "queued" && job.payload.dispatch === "extension" && !job.payload.extension) {
      return { job, created: false };
    }
    if (!job?.payload.extension) throw new CollectionError(404, "插件任务不存在");
    if (body.action === "get") {
      const meta = job.payload.extension;
      if (["preparing", "uploading", "submitting"].includes(meta.phase) && Date.now() - meta.updatedAt > extensionPublishInactivityMs(job.payload)) {
        const phase = meta.submittedAt ? "unknown" : "needs_action";
        const lastStage = meta.message && meta.message !== PUBLISH_LABELS[meta.phase] ? `；最后进度：${meta.message}` : "";
        const message = ((meta.submittedAt ? "执行已中断，请核对平台结果，不会自动重发" : "执行已中断，可在检查浏览器后继续发布") + lastStage).slice(0, 240);
        const [updated] = await tx.update(publishJobs).set({ status: "waiting_user_action", lastError: message, payload: { ...job.payload, extension: { ...meta, phase, message, updatedAt: Date.now() } } }).where(eq(publishJobs.id, job.id)).returning();
        return { job: updated, created: false };
      }
      return { job, created: false };
    }
    if (body.action === "confirm_deleted") {
      const meta = job.payload.extension;
      if (body.confirmed !== true || typeof body.retireTask !== "boolean" || typeof body.executionId !== "string") throw new CollectionError(400, "请明确确认已在平台删除，并选择是否保留任务");
      const lastDeleted = meta.deletedSubmissions?.at(-1);
      if (meta.deletionConfirmedAt && !meta.submittedAt && lastDeleted?.executionId === body.executionId && Boolean(meta.deletionRetired) === body.retireTask) return { job, created: false };
      if (body.executionId !== meta.executionId || !meta.submittedAt || job.publishRecordId || !["reviewing", "unknown", "needs_action"].includes(meta.phase)) throw new CollectionError(409, "发布状态已变化；已有作品记录请在作品记录处确认删除");
      const [task] = await tx.select().from(planTasks).where(and(eq(planTasks.id, job.taskId), eq(planTasks.profileId, profileId))).for("update");
      if (!task) throw new CollectionError(404, "任务不属于当前档案");
      const now = Date.now();
      const message = body.retireTask ? "用户确认已在平台删除，不再发布" : "用户确认已在平台删除，可重新发布（沿用上次文案与素材）";
      const extension = { ...meta, executionId: randomUUID(), phase: "needs_action" as const, submittedAt: undefined, noteUrl: undefined, deletionConfirmedAt: now, deletionRetired: body.retireTask, updatedAt: now, message,
        deletedSubmissions: [...(meta.deletedSubmissions ?? []), {executionId:meta.executionId,submittedAt:meta.submittedAt,confirmedAt:now,...(meta.noteUrl ? {noteUrl:meta.noteUrl} : {})}] };
      const [updated] = await tx.update(publishJobs).set({status:body.retireTask ? "failed_abandoned" : "waiting_user_action",finishedAt:body.retireTask ? now : null,lastError:null,payload:{...job.payload,extension}}).where(eq(publishJobs.id,job.id)).returning();
      await tx.update(planTasks).set({status:body.retireTask ? "skipped" : "ready"}).where(eq(planTasks.id,task.id));
      return {job:updated,created:false};
    }
    if (body.action === "resume_job") {
      const meta = job.payload.extension;
      if (meta.deletionRetired || meta.submittedAt || meta.phase !== "needs_action" || job.publishRecordId) throw new CollectionError(409, "该任务已提交或正在执行，不能重新上传");
      const now = Date.now();
      const [updated] = await tx.update(publishJobs).set({ status: "uploading", attemptCount: job.attemptCount + 1, lastError: null, payload: { ...job.payload, extension: { ...meta, deletionConfirmedAt: undefined, deletionRetired: undefined, executionId: randomUUID(), phase: "preparing", message: PUBLISH_LABELS.preparing, updatedAt: now } } }).where(eq(publishJobs.id, job.id)).returning();
      return { job: updated, created: true };
    }
    const meta = job.payload.extension;
    if (body.action !== "event" || body.executionId !== meta.executionId || typeof body.phase !== "string" || !(body.phase in PUBLISH_LABELS)) throw new CollectionError(400, "发布回执不合法");
    const phase = body.phase as PublishPhase;
    if (!canPublishTransition(meta.phase, phase)) throw new CollectionError(409, "拒绝重复提交或过期状态");
    if (["reviewing", "published"].includes(phase) && !meta.submittedAt) throw new CollectionError(409, "尚未提交，不能报告发布结果");
    let noteUrl = meta.noteUrl;
    if (body.noteUrl !== undefined) {
      // 用**该任务的渠道**解析 —— 原先写死 xhsId,知乎的作品链接会被判「不合法」。
      // 规范化改成「去 query / fragment」而不是拼某个渠道的 URL 模板:
      // 效果一样(xhs 的 xsec_token、知乎的跟踪参数都被丢掉)且渠道无关。
      const parser = idParserFor(job.channel);
      if (typeof body.noteUrl !== "string" || !parser?.content(body.noteUrl)) throw new CollectionError(400, "作品链接不合法");
      const clean = new URL(body.noteUrl);
      clean.search = "";
      clean.hash = "";
      noteUrl = clean.toString();
      if (meta.noteUrl && meta.noteUrl !== noteUrl) throw new CollectionError(409, "作品链接发生冲突");
    }
    if (phase === "published" && !noteUrl) throw new CollectionError(400, "发布成功须提供已核对的作品链接");
    const now = Date.now();
    const extension = { ...meta, phase, updatedAt: now, noteUrl, submittedAt: phase === "submitting" ? now : meta.submittedAt, message: typeof body.message === "string" ? body.message.slice(0, 240) : PUBLISH_LABELS[phase] };
    const status = phase === "published" ? "published" : phase === "reviewing" ? "platform_reviewing" : ["needs_action", "unknown"].includes(phase) ? "waiting_user_action" : "uploading";
    const recordId = phase === "published" ? `pub_${job.id}` : job.publishRecordId;
    if (phase === "published") {
      await tx.insert(publishRecords).values({ id: recordId!, taskId: job.taskId, profileId, accountId: job.accountId, channel: job.channel, url: noteUrl!, title: job.payload.title, publishedAt: now, replacesRecordId: job.payload.replacesRecordId ?? null, variantId: job.payload.variantId }).onConflictDoNothing();
      await tx.update(planTasks).set({ status: "published" }).where(eq(planTasks.id, job.taskId));
    }
    const [updated] = await tx.update(publishJobs).set({ payload: { ...job.payload, extension }, status, lastError: ["unknown", "needs_action"].includes(phase) ? extension.message : null, publishRecordId: recordId, finishedAt: phase === "published" ? now : null }).where(eq(publishJobs.id, job.id)).returning();
    return { job: updated, created: false };
  });
}

/**
 * 认领一条**排队中**的任务,把它交给插件执行(docs/41 §3.2 的无人值守插件路径)。
 *
 * 与 `create` 的关键区别:**认领,不新建**。create 是按内容算 id 的幂等重入,而排队任务
 * (审核中心入队时建的)本来就占着那条内容 —— 复用 create 只会拿到 `created: false`,
 * 然后被桌面端按「这条内容已经有一条发布任务了」拒掉。
 *
 * `allowed` 是**策略**,由调用方给(今天就是 core 的能力位 `autoPublishExtension`)——
 * 传进来而不是在函数里读,是为了让「先有实现,再开位」这道闸门**两边都测得到**:
 * 位没开的渠道在真机上根本走不到这里,而认领本身的状态判据得有人盯着。
 */
export async function claimQueuedJobForExtension(
  tx: TenantDb,
  input: { jobId: string; profileId: string; allowed: (channel: Channel) => boolean },
): Promise<PublishJob> {
  const [job] = await tx.select().from(publishJobs).where(and(eq(publishJobs.id, input.jobId), eq(publishJobs.profileId, input.profileId))).for("update");
  if (!job) throw new CollectionError(404, "发布任务不存在");
  if (job.payload.extension) throw new CollectionError(409, "这条任务已经在插件里执行了");
  if (job.scheduledAt > Date.now()) throw new CollectionError(409, "尚未到计划发布时间");
  if (job.status !== "queued") throw new CollectionError(409, "这条任务已经不在排队了");
  const [account] = await tx.select().from(mediaAccounts).where(and(eq(mediaAccounts.id, job.accountId), accountInProfile(input.profileId))).for("update");
  const label = CHANNEL_LABELS[job.channel] ?? job.channel;
  if (!account || account.autoDisabled) throw new CollectionError(409, `请选择可用的${label}账号`);
  if (!input.allowed(job.channel)) throw new CollectionError(409, `「${label}」还没有插件路径的无人值守发布`);
  try { validatePublishPayload(job.payload, job.channel); } catch (error) { throw new CollectionError(400, error instanceof Error ? error.message : "发布内容不合法"); }
  const expectedAccountId = idParserFor(job.channel)?.account(account.profileUrl) ?? null;
  if (!expectedAccountId) throw new CollectionError(409, `请先填写${label}账号的标准主页链接`);
  const now = Date.now();
  const [claimed] = await tx.update(publishJobs).set({
    status: "uploading",
    startedAt: now,
    attemptCount: job.attemptCount + 1,
    lastError: null,
    // `dispatch` 留着 —— 它说的是「这条任务走哪条路」,后面的回报阶段还要靠它认路
    payload: { ...job.payload, extension: { executionId: randomUUID(), expectedAccountId, phase: "preparing", updatedAt: now, message: PUBLISH_LABELS.preparing } },
  }).where(eq(publishJobs.id, job.id)).returning();
  // drizzle 的 returning() 把 text 列推成 `string`,而这里必须是状态机里的名字 ——
  // 值是我们自己刚写进去的,收窄是安全的;文件里其它几处靠「返回值类型不标注」绕开,
  // 而这个函数要导出给测试用,得有个明确的类型。
  return { ...claimed, status: claimed.status as PublishJob["status"] };
}
