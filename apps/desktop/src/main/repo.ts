import {creationScope, isIndependentCreation, isDefaultCreationTitle, creationTitleFromIntent, CHANNEL_SELECTABLE_FORMATS} from '@gravity/core';
import { parsePlanRevisions, type PlanTaskRevision } from '@gravity/core';
import type { AdapterRecovery } from '@gravity/core';
import type { RecoverableWorkspace, WorkspaceStartInput, WorkspaceStartResult } from '@gravity/core';
import type {
  Asset,
  AssetKind,
  Channel,
  ChatMessage,
  ChatSession,
  Comment,
  CommentCluster,
  CommentFollowup,
  Diagnosis,
  GeneratedContent,
  Line,
  MediaAccount,
  MetricEntry,
  Plan,
  PlanTask,
  Profile,
  PublishJob,
  PublishJobInput,
  PublishJobStatusName,
  PublishOverviewItem,
  PublishRecord,
  Strategy,
  TaskStatus,
  WeeklyReview,
  AccountStatSnapshot,
  ChatViewContext,
} from "@gravity/core";
import {
  readableAsset,
  genId,
  isKnownChannel,
  normalizeWeeklyReviewDraft,
  parseViewContext,
  pruneStaleCadence,
  pruneStaleChannels,
} from "@gravity/core";
import { cleanupAssetFile } from "./assets/library/assetDelete";
import { apiMode, apiV1, ApiUnavailableError, ApiError } from "./apiClient";
import { captureChatMirror, assertChatMirror, cacheSession, cacheMessage, cachedSessions, cachedMessages, replaceCachedSessions, replaceCachedMessages, removeCachedSession, type MirrorContext } from "./chat/memory/chatMirror";
import * as local from "./localRepo";
import { emitToRenderer } from "./events";

/**
 * 数据访问门面(技术方案 §3.9 实施顺序 ④):
 * - API 模式(GRAVITY_API_URL 已配置):业务数据全部经服务端 API,云端为唯一权威;
 *   聊天记录额外写本地 SQLite 镜像(§3.10 数据例外,云端成功后追加,离线只读降级);
 * - 未配置:维持本地 SQLite(mock / M1 dogfooding 行为不变)。
 * 所有函数为 async;调用方(ipc / agent)已相应改为 await。
 */

// ---- 轨道 / 设备态指针 ----

/**
 * 轨道:有档案时即档案类型。
 * `knownProfile` 传入调用方刚取到的档案可省掉一次 `GET /profiles`(issue #89)——
 * `state-changed` 每次工具调用都会触发,重复往返会被放大成十几次。
 */
export async function getActiveLine(knownProfile?: Profile | null): Promise<Line | null> {
  if (!apiMode()) return local.getActiveLine();
  const profile = knownProfile !== undefined ? knownProfile : (await apiV1.getActiveProfile()).profile;
  if (profile) return profile.kind;
  const { value } = await apiV1.getKv("active_line");
  return value === "product" || value === "personal" ? value : null;
}

export async function setActiveLine(line: Line): Promise<void> {
  if (!apiMode()) {
    local.setActiveLine(line);
    return;
  }
  await apiV1.setKv("active_line", line);
}

export async function getLastPageText(): Promise<string | null> {
  if (!apiMode()) return local.getLastPageText();
  const { value } = await apiV1.getKv("last_page_text");
  return value;
}

export async function setLastPageText(text: string): Promise<void> {
  if (!apiMode()) {
    local.setLastPageText(text);
    return;
  }
  await apiV1.setKv("last_page_text", text.slice(0, 24000));
}

// ---- 档案 ----
let workspaceRevision = 0;
const workspacePending = new Map<number, string>();
function workspaceReadContext() {
  const identity = apiV1.getContextKey(), revision = workspaceRevision;
  if ([...workspacePending.values()].includes(identity)) throw new Error('工作空间正在切换，请稍后重试');
  return () => {
    if (identity !== apiV1.getContextKey() || revision !== workspaceRevision) throw new Error('登录会话或工作空间已变化，请刷新后重试');
  };
}
async function changeWorkspace(request: () => Promise<unknown>, profileId: string | null): Promise<void> {
  const identity = apiV1.getContextKey();
  if ([...workspacePending.values()].includes(identity)) throw new Error("工作空间正在切换，请稍后重试");
  const revision = ++workspaceRevision;
  workspacePending.set(revision, identity);
  try {
    await request();
    if (identity !== apiV1.getContextKey() || revision !== workspaceRevision) throw new Error('登录会话或工作空间已变化，请刷新后重试');
    local.mirrorActiveProfile(profileId);
  } finally { workspacePending.delete(revision); }
}


export async function saveProfile(profile: Profile): Promise<void> {
  if (!apiMode()) {
    local.saveProfile(profile);
    return;
  }
  const identity = apiV1.getContextKey();
  await changeWorkspace(async () => {
    await apiV1.saveProfile(profile);
    if (identity !== apiV1.getContextKey()) throw new Error('登录会话已变化，请重新核对档案');
    const saved = await apiV1.getActiveProfile();
    if (saved.profile?.id !== profile.id) {
      // 旧服务端可能仅保存到了全局指针；不能报告保存成功后让后续诊断读到空档案。
      throw new Error('档案已写入，但当前工作空间未正确关联。请更新或重启本地服务端，再从工作空间列表选择该档案；无需重新填写。');
    }
  }, profile.id);
}

export async function getActiveProfile(): Promise<Profile | null> {
  if (!apiMode()) return local.getActiveProfile();
  const assertCurrent = workspaceReadContext();
  const { profile } = await apiV1.getActiveProfile();
  assertCurrent();
  local.mirrorActiveProfile(profile?.id ?? null);
  return profile;
}

export async function clearActiveProfile(): Promise<void> {
  if (!apiMode()) {
    local.clearActiveProfile();
    return;
  }
  await changeWorkspace(() => apiV1.clearActiveProfile(), null);
}

export async function listProfiles(): Promise<Profile[]> {
  const rows = !apiMode() ? local.listProfiles() : (await apiV1.listProfiles()).profiles;
  const deduped = new Map<string, Profile>();
  for (const p of rows) {
    if (p?.id && !deduped.has(p.id)) deduped.set(p.id, p);
  }
  return Array.from(deduped.values());
}

export async function createWorkspace(input: WorkspaceStartInput): Promise<WorkspaceStartResult> {
  if (!apiMode()) return local.createWorkspace(input);
  const context = captureChatMirror();
  assertChatMirror(context);
  let result: WorkspaceStartResult | undefined;
  await changeWorkspace(async () => {
    try { result = await apiV1.createWorkspace(input); }
    catch (error) {
      if (error instanceof ApiError && [404, 405].includes(error.status)) throw new Error("当前服务端尚不支持保存待完善工作空间，请更新服务端后重试");
      throw error;
    }
    if (result.profile?.id !== `prof_${input.requestId}` || !result.session?.id || result.session.profileId !== result.profile.id) {
      throw new Error("服务端未返回完整的工作空间关联，请更新服务端后重试");
    }
    assertChatMirror(context);
  }, `prof_${input.requestId}`);
  if (!result) throw new Error("工作空间创建结果不完整，请重试");
  try { cacheSession(context, { ...result.session, profileId: result.profile.id }); }
  catch (error) { console.warn("[gravity] 新工作空间会话镜像刷新失败:", error); }
  return result;
}

export async function recoverableWorkspaces(): Promise<RecoverableWorkspace[]> {
  if (!apiMode()) return local.recoverableWorkspaces();
  return (await apiV1.recoverableWorkspaces()).sessions;
}

/**
 * 当前活跃档案 id(同步读取 settings KV,本地决策专用)。
 * 用于素材文件按档案子目录隔离等「本地设备态」决策 —— 不需要异步等云端。
 */
export function getActiveProfileId(): string | null {
  return local.getActiveProfileId();
}

export async function switchProfile(profileId: string): Promise<void> {
  if (!apiMode()) {
    local.switchProfile(profileId);
    return;
  }
  await changeWorkspace(() => apiV1.switchProfile(profileId), profileId);
}

export async function deleteProfile(profileId: string): Promise<void> {
  if (!apiMode()) {
    local.deleteProfile(profileId);
    return;
  }
  // 服务端把该档案下素材的 filePath 一并返回,这里 unlink —— 否则「永久清除」
  // 只清了元数据,文件残留到下次 purgeExpiredAssets 才被扫到(review #5)
  const { filePaths } = await apiV1.deleteProfile(profileId);
  for (const fp of filePaths ?? []) cleanupAssetFile(fp);
  if (local.getActiveProfileId() === profileId) local.mirrorActiveProfile(null);
}

/** 归档档案(M2 软删):置 deleted_at 进回收站,业务数据不动。
 * UI 层用此替代旧的「立即删除」 —— 用户可见的是「移到回收站,15 天后清除」。 */
export async function archiveProfile(profileId: string): Promise<void> {
  if (!apiMode()) {
    local.archiveProfile(profileId);
    return;
  }
  await apiV1.archiveProfile(profileId);
  // 服务端归档时会清活跃指针,本地镜像跟上
  if (local.getActiveProfileId() === profileId) local.mirrorActiveProfile(null);
}

/** 还原归档档案(回收站「还原」按钮) */
export async function restoreProfile(profileId: string): Promise<void> {
  if (!apiMode()) {
    local.restoreProfile(profileId);
    return;
  }
  await apiV1.restoreProfile(profileId);
}

/** 列出归档中的档案(回收站) */
export async function listArchivedProfiles(): Promise<Array<Profile & { deletedAt: number }>> {
  if (!apiMode()) return local.listArchivedProfiles();
  const { profiles } = await apiV1.listArchivedProfiles();
  return profiles;
}

/** 永久清除档案(回收站「永久删除」按钮 或 15 天过期清理):本地走 purgeProfile,
 * API 模式走 deleteProfile(等同硬删,语义一致)。 */
export async function purgeProfile(profileId: string): Promise<void> {
  await deleteProfile(profileId);
}

export async function discardUnconfirmedStrategy(): Promise<void> {
  const profile = await getActiveProfile();
  if (!profile) return;
  if (!apiMode()) {
    local.discardUnconfirmedStrategy(profile.id);
    return;
  }
  await apiV1.discardDraft();
}

// ---- 诊断 ----

export async function saveDiagnosis(d: Diagnosis): Promise<void> {
  if (!apiMode()) {
    local.saveDiagnosis(d);
    return;
  }
  await apiV1.saveDiagnosis(d);
}

export async function getLatestDiagnosis(profileId: string): Promise<Diagnosis | null> {
  if (!apiMode()) return local.getLatestDiagnosis(profileId);
  const { diagnosis } = await apiV1.getLatestDiagnosis(profileId);
  return diagnosis;
}

// ---- 策略 ----

export async function saveStrategy(s: Strategy): Promise<void> {
  if (!apiMode()) {
    local.saveStrategy(s);
    return;
  }
  await apiV1.saveStrategy(s);
}

/** 编辑已存在策略(用户改完保存,confirmedAt 保留)。
 *  API 模式走 PATCH /strategies/:id,本地走 local.updateStrategy。 */
export async function updateStrategy(id: string, patch: Strategy): Promise<void> {
  if (!apiMode()) {
    local.updateStrategy(id, patch);
    return;
  }
  await apiV1.updateStrategy(id, patch);
}

/** 读回策略时剔除已下线渠道。渠道从 CHANNELS 移除后,旧策略里仍留着已删渠道 id
 *  (2026-09-18 收敛就是这样);不清洗的话 CHANNEL_LABELS 取不到标签 → 定位与规划渲染
 *  出一条空行,而计划生成按枚举把这些任务丢掉,页面和结果对不上。
 *  只过滤读回的值,库里的原始行不动。 */
function pruneStrategyChannels(strategy: Strategy): Strategy {
  return {
    ...strategy,
    channelPriority: pruneStaleChannels(strategy.channelPriority),
    cadence: pruneStaleCadence(strategy.cadence),
  };
}

export async function getLatestStrategy(profileId: string): Promise<Strategy | null> {
  const strategy = apiMode()
    ? (await apiV1.getLatestStrategy(profileId)).strategy
    : local.getLatestStrategy(profileId);
  return strategy ? pruneStrategyChannels(strategy) : null;
}

export async function confirmStrategy(strategyId: string): Promise<void> {
  if (!apiMode()) {
    local.confirmStrategy(strategyId);
    return;
  }
  await apiV1.confirmStrategy(strategyId);
}

// ---- 会话与消息(API 模式:云端权威 + 本地镜像) ----

async function mirrorCreateSession(context: MirrorContext, session: ChatSession): Promise<void> {
  try {
    cacheSession(context, session);
  } catch (err) {
    console.error("[gravity] 聊天本地镜像写入失败(忽略):", err);
  }
}

async function mirrorAddMessage(context: MirrorContext, msg: ChatMessage): Promise<void> {
  try {
    cacheMessage(context, msg);
  } catch (err) {
    console.error("[gravity] 聊天本地镜像写入失败(忽略):", err);
  }
}

/** 回收站条目数(供 UI 角标用,避免拉完整列表) */
export async function countTrashedAssets(): Promise<number> {
  if (!apiMode()) return local.countTrashedAssets();
  // API 模式:拉一次 list(trash:true)即可(后续后端可加 count 端点)
  const { assets } = await apiV1.listAssets(undefined, { trash: true });
  return assets.length;
}

/** 立即永久删除回收站单条素材(不等到 15 天) */
export async function purgeAsset(id: string): Promise<void> {
  if (!apiMode()) {
    local.purgeAsset(id);
    return;
  }
  const { filePath } = await apiV1.purgeAsset(id);
  cleanupAssetFile(filePath);
}

/** 当前活跃档案的会话列表(按 createdAt desc 倒序;无活跃档案返回空) */
export async function listSessions(): Promise<local.SessionMeta[]> {
  if (!apiMode()) return local.listSessions();
  const context = captureChatMirror();
  assertChatMirror(context);
  const profileId = local.getActiveProfileId();
  try {
    const { sessions, profileId: confirmedProfile } = await apiV1.listSessions();
    assertChatMirror(context);
    // 旧服务没有返回归属时不猜测、不覆盖其他档案缓存。
    if (confirmedProfile !== undefined) {
      try { replaceCachedSessions(context, confirmedProfile, sessions); }
      catch (error) { console.warn("[gravity] 会话镜像刷新失败:", error); }
    }
    return sessions;
  } catch (err) {
    assertChatMirror(context);
    if (!(err instanceof ApiUnavailableError)) throw err;
    const backup = cachedSessions(context, profileId);
    if (backup.length > 0) return backup;
    // 读取失败不等于没有历史,让界面显示错误和重试。
    throw err;
  }
}

/** 切到历史 session(同档案内);后续 chat.history 读新 session */
export async function switchSession(sessionId: string): Promise<void> {
  if (!apiMode()) {
    local.switchSession(sessionId);
    return;
  }
  await apiV1.switchSession(sessionId);
}

/** 读取消息:API 模式在线读云端;网络失败降级读本地镜像并发事件通知(§3.10) */
export async function listMessages(sessionId: string): Promise<ChatMessage[]> {
  if (!apiMode()) return local.listMessages(sessionId);
  const context = captureChatMirror();
  assertChatMirror(context);
  try {
    const { messages } = await apiV1.listMessages(sessionId);
    assertChatMirror(context);
    // 服务端按库里的样子返(view_context 是 JSON 字符串),对象化只在这一处
    const parsed = messages.map((m) => ({ ...m, viewContext: parseViewContext(m.viewContext) }));
    try { replaceCachedMessages(context, sessionId, parsed); }
    catch (error) { console.warn("[gravity] 消息镜像刷新失败:", error); }
    return parsed;
  } catch (err) {
    assertChatMirror(context);
    if (!(err instanceof ApiUnavailableError)) throw err;
    const backup = cachedMessages(context, sessionId);
    if (backup.length === 0) throw err;
    console.error("[gravity] 云端消息读取失败,降级本地镜像:", err);
    emitToRenderer("chat:event", {
      type: "error",
      message: "网络不可用,当前显示本地备份的聊天记录(可能不是最新)",
    });
    return backup;
  }
}

export async function createSession(title: string): Promise<ChatSession> {
  if (!apiMode()) return local.createSession(title);
  const context = captureChatMirror();
  assertChatMirror(context);
  const profileId = local.getActiveProfileId();
  const session: ChatSession = { id: genId("sess"), title, createdAt: Date.now() };
  const result = await apiV1.createSession(session); // 服务端同时写 active_session_id
  // 旧服务未返回归属时使用已同步的档案指针,避免镜像变成孤儿会话。
  assertChatMirror(context);
  await mirrorCreateSession(context, { ...session, profileId: result.profileId !== undefined ? result.profileId : profileId });
  return session;
}

/** 硬删会话(评审 #177):模式自适配;API 模式下云端删成功后才清本地镜像 */
export async function deleteSession(sessionId: string): Promise<void> {
  if (!apiMode()) {
    local.deleteSession(sessionId);
    return;
  }
  const context = captureChatMirror();
  assertChatMirror(context);
  await apiV1.deleteSession(sessionId);
  assertChatMirror(context);
  removeCachedSession(context, sessionId);
}

export async function addChatMessage(
  sessionId: string,
  role: ChatMessage["role"],
  content: string,
  toolName?: string,
  /** 发这条消息时用户在看什么(只有 user 消息会带,docs/43 §2.2) */
  viewContext?: ChatViewContext,
): Promise<ChatMessage> {
  if (!apiMode()) return local.addChatMessage(sessionId, role, content, toolName, viewContext);
  const context = captureChatMirror();
  assertChatMirror(context);
  const msg: ChatMessage = {
    id: genId("msg"),
    sessionId,
    role,
    content,
    toolName,
    createdAt: Date.now(),
    viewContext,
  };
  await apiV1.addChatMessage(sessionId, msg); // 云端成功后才写镜像,镜像不领先云端
  assertChatMirror(context);
  await mirrorAddMessage(context, msg);
  return msg;
}

export async function getActiveSessionId(): Promise<string | null> {
  if (!apiMode()) return local.getActiveSessionId();
  const { value } = await apiV1.getKv("active_session_id");
  return value;
}

export async function ensureActiveSession(title = "对话"): Promise<string> {
  const existing = await getActiveSessionId();
  if (existing) return existing;
  return (await createSession(title)).id;
}

// ---- 计划与任务 ----

export async function savePlan(plan: Plan, tasks: PlanTask[]): Promise<void> {
  if (!apiMode()) {
    local.savePlan(plan, tasks);
    return;
  }
  await apiV1.savePlan(plan, tasks);
}

/** Append a caller-identified task without replacing the current plan; retries keep its id. */
export async function saveSinglePlannedTask(plan: Plan, task: PlanTask): Promise<void> {
  if (task.planId !== plan.id || !task.profileId || task.profileId !== (await getActiveProfile())?.id) throw Error('工作空间或计划已切换');
  if (apiMode()) { await apiV1.savePlan(plan, [task]); return; }
  const current = local.getActivePlanBundle();
  if (current && current.plan.id !== plan.id) throw Error('当前计划已改变，请重新安排');
  const existing = local.getPlanTask(task.id);
  if (existing) {
    if (existing.planId !== plan.id) throw Error('任务已存在于另一份计划');
    return;
  }
  if (current) local.addPlanTask(task);
  else local.savePlan(plan, [task]);
}

/** 在当前计划追加单条任务，保留原有排期与已发布记录。 */
export async function addPlanTask(input: Pick<PlanTask, "date" | "channel" | "format" | "topic" | "angle" | "goal">, expected?: { planId: string; profileId: string }): Promise<PlanTask> {
  const bundle = await getActivePlanBundle();
  if (!bundle) {
    if (expected) throw new Error("计划已改变，请重新读取后添加任务");
    const profile = await getActiveProfile();
    if (!profile) throw new Error("请先选择工作空间");
    if (!isKnownChannel(input.channel) || !input.topic.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("任务信息不完整");
    let strategy = await getLatestStrategy(profile.id);
    if (!strategy) {
      // A storage parent for user-authored tasks, not an approved marketing strategy.
      const base = { id: genId("strategy"), profileId: profile.id, channelPriority: [input.channel], goals30d: [], cadence: [], createdAt: Date.now() };
      strategy = profile.kind === 'product'
        ? { ...base, kind: 'product', positioning: '手动创作，推广方向尚未设定', personas: [], sellingPoints: [], topicDirections: [input.topic.trim()] }
        : { ...base, kind: 'personal', trackName: '手动创作', persona: '', differentiation: '', benchmarks: [], contentPillars: [input.topic.trim()] };
      if ((await getActiveProfile())?.id !== profile.id) throw new Error("工作空间已切换");
      await saveStrategy(strategy);
    }
    const plan: Plan = { id: genId("plan"), profileId: profile.id, strategyId: strategy.id, startDate: input.date, days: 1, rationale: '用户手动安排的第一篇作品，后续按需增加', createdAt: Date.now() };
    const task: PlanTask = { ...input, id: genId("task"), profileId: profile.id, planId: plan.id, topic: input.topic.trim(), status: "todo" };
    await saveSinglePlannedTask(plan, task);
    return task;
  }
  if (expected && (bundle.plan.id !== expected.planId || (await getActiveProfile())?.id !== expected.profileId)) throw new Error("档案或计划已切换，请重新读取后添加任务");
  if (!isKnownChannel(input.channel) || !input.topic.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("任务信息不完整");
  const task: PlanTask = { ...input, id: genId("task"), planId: bundle.plan.id, topic: input.topic.trim(), status: "todo" };
  if (apiMode()) await apiV1.savePlan(bundle.plan, [task]);
  else local.addPlanTask(task);
  return task;
}

export async function revisePlanTasks(planId: string, profileId: string, updates: PlanTaskRevision[]): Promise<void> {
  const parsed = parsePlanRevisions(updates);
  const bundle = await getActivePlanBundle();
  if (!bundle || bundle.plan.id !== planId || (await getActiveProfile())?.id !== profileId) throw new Error("档案或计划已切换，请重新读取");
  if (apiMode()) await apiV1.revisePlanTasks(planId, profileId, parsed);
  else local.revisePlanTasks(planId, profileId, parsed);
}

export async function getLatestPlan(strategyId: string): Promise<Plan | null> {
  if (!apiMode()) return local.getLatestPlan(strategyId);
  const { plan } = await apiV1.getLatestPlan(strategyId);
  return plan;
}

/** 剔除已下线渠道的任务(同 pruneStrategyChannels 的理由 —— 这些渠道没有适配器、
 *  没有发布入口、没有合规表,留下来只是一条点不动的空卡片)。库里原始行不动。 */
function pruneStaleTasks(tasks: PlanTask[]): PlanTask[] {
  return tasks.filter((t) => isKnownChannel(t.channel));
}

export async function listPlanTasks(planId: string): Promise<PlanTask[]> {
  const tasks = apiMode() ? (await apiV1.listPlanTasks(planId)).tasks : local.listPlanTasks(planId);
  return pruneStaleTasks(tasks);
}

export async function getPlanTask(taskId: string): Promise<PlanTask | null> {
  const task = apiMode() ? (await apiV1.getPlanTask(taskId)).task : local.getPlanTask(taskId);
  return task && isKnownChannel(task.channel) ? task : null;
}

export async function setTaskStatus(taskId: string, status: TaskStatus, contentId?: string): Promise<void> {
  // 任务还没有草稿时 contentId 为空。API 模式必须让它彻底缺席:服务端把 null / 空串
  // 判成「内容编号不合法」,恢复生成会因此失败(2026-11-06)。
  const nextContentId = contentId || undefined;
  if (!apiMode()) {
    local.setTaskStatus(taskId, status, nextContentId);
    return;
  }
  await apiV1.setTaskStatus(taskId, status, nextContentId);
}

/** 旧计划知乎 answer → article；服务端/本地都要同时改任务与内容。 */
export async function repairLegacyZhihuAnswer(taskId: string): Promise<{ contentId?: string | null }> {
  if (!apiMode()) return local.repairLegacyZhihuAnswer(taskId);
  return apiV1.repairLegacyZhihuAnswer(taskId);
}

export async function getActivePlanBundle(): Promise<{ plan: Plan; tasks: PlanTask[] } | null> {
  if (!apiMode()) return local.getActivePlanBundle();
  const profile = await getActiveProfile();
  if (!profile) return null;
  const strategy = await getLatestStrategy(profile.id);
  if (!strategy) return null;
  const plan = await getLatestPlan(strategy.id);
  if (!plan) return null;
  return { plan, tasks: await listPlanTasks(plan.id) };
}

/** 清空某计划的所有任务(评审 §3 段"清理任务")。plan 本身保留,可重生成。
 *  本地模式:local.clearPlanTasks(SQLite 直删 + 跨档案保护)
 *  API 模式:DELETE /plans/tasks?planId=... */
export async function clearPlanTasks(planId: string): Promise<{ ok: boolean; deleted: number }> {
  if (!apiMode()) {
    const deleted = local.clearPlanTasks(planId);
    return { ok: true, deleted };
  }
  const res = await apiV1.clearPlanTasks(planId);
  return { ok: res.ok, deleted: res.deleted };
}

export async function mutateSingleTask(input: import('@gravity/core').TaskMutation): Promise<{ taskId?: string }> {
  if (!apiMode()) return local.mutateSingleTask(input);
  return apiV1.mutateSingleTask(input);
}

// ---- 生成内容 ----

export async function saveContent(content: GeneratedContent): Promise<void> {
  if (!apiMode()) {
    local.saveContent(content);
    return;
  }
  await apiV1.saveContent(content);
}

export async function getContent(contentId: string): Promise<GeneratedContent | null> {
  if (!apiMode()) return local.getContent(contentId);
  const { content } = await apiV1.getContent(contentId);
  return content;
}

export async function updateContent(
  contentId: string,
  patch: { variants: GeneratedContent["variants"]; usedAssetIds?: string[]; expectedRevision?: string },
): Promise<{ revision?: string } | void> {
  if (!apiMode()) {
    local.updateContent(contentId, patch);
    return;
  }
  return apiV1.updateContent(contentId, patch);
}

export async function listContents(): Promise<GeneratedContent[]> {
  if (!apiMode()) return local.listContents();
  const { contents } = await apiV1.listContents();
  return contents;
}

/** 硬删除一条生成内容(无文件本体,直接 DELETE 即可)。 */
export async function removeContent(contentId: string): Promise<boolean> {
  if (!apiMode()) return local.deleteContent(contentId);
  // API 模式:走 DELETE /contents/:id(同 PATCH 跨档案保护,404 而非 403)
  await apiV1.deleteContent(contentId);
  return true;
}

// ---- 素材(文件本体留本地,仅元数据上云) ----

export async function listAssets(kind?: AssetKind, opts?: { trash?: boolean }): Promise<Asset[]> {
  if (!apiMode()) return local.listAssets(kind, opts).map(readableAsset);
  const { assets } = await apiV1.listAssets(kind, opts);
  return assets.map(readableAsset);
}

export async function addAsset(asset: Asset, opts?: { shared?: boolean }): Promise<{ inserted: boolean }> {
  if (!apiMode()) return local.addAsset(asset, opts);
  const result = await apiV1.addAsset(asset, opts);
  return { inserted: result.inserted !== false };
}

export async function deleteAsset(id: string): Promise<void> {
  if (!apiMode()) {
    local.deleteAsset(id);
    return;
  }
  await apiV1.deleteAsset(id);
}

export async function restoreAsset(id: string): Promise<void> {
  if (!apiMode()) {
    local.restoreAsset(id);
    return;
  }
  await apiV1.restoreAsset(id);
}

/** 清除回收站里超过保留期的素材;API 模式服务端删元数据、此处清本地文件 */
export async function purgeExpiredAssets(): Promise<number> {
  if (!apiMode()) return local.purgeExpiredAssets();
  const { purged } = await apiV1.purgeAssets();
  for (const p of purged) cleanupAssetFile(p.filePath);
  return purged.length;
}

/**
 * 启动时清理过期归档档案(M2 回收站 15 天策略)。
 * API 模式没有服务端定时任务,由客户端启动时拉一次归档列表、把过期的逐个清掉 ——
 * 清除走 deleteProfile(级联删业务数据),与本地模式语义一致。
 */
export async function purgeExpiredArchivedProfiles(maxAgeDays: number): Promise<number> {
  if (!apiMode()) return local.purgeExpiredArchivedProfiles(maxAgeDays);
  const cutoff = Date.now() - maxAgeDays * 86_400_000;
  const archived = await listArchivedProfiles();
  const expired = archived.filter((p) => p.deletedAt < cutoff);
  // 并发删除:串行会让启动时间随过期档案数线性放大(review #4);
  // allSettled 让单个失败不拖累其余,下次启动重试
  const results = await Promise.allSettled(expired.map((p) => deleteProfile(p.id)));
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      console.warn(`[gravity] 清除过期归档档案 ${expired[i]?.id} 失败(下次启动重试):`, r.reason);
    }
  });
  // 返回**实际删成功**的数量,不是待删数 —— 否则启动清理不可观测(review #3)
  return results.filter((r) => r.status === "fulfilled").length;
}

// ---- 发布记录与数据 ----

export async function addPublishRecord(record: PublishRecord): Promise<void> {
  if (!apiMode()) {
    local.addPublishRecord(record);
    return;
  }
  await apiV1.addPublishRecord(record);
}

export async function listPublishRecordsForTask(taskId: string): Promise<PublishRecord[]> {
  if (!apiMode()) return local.listPublishRecordsForTask(taskId);
  const { records } = await apiV1.listPublishRecordsForTask(taskId);
  return records;
}

/** 评审 #154:用户从平台删内容后,本地 record 该被清理。
 * 当前只在本地 SQLite 跑(链接有效性是单设备的事,server 端不存原始 URL);
 * apiV1 暂不实现清理。 */
export async function deletePublishRecord(id: string): Promise<void> {
  if (!apiMode()) {
    local.deletePublishRecord(id);
    return;
  }
  await apiV1.deletePublishRecord(id);
}

export async function confirmPublishDeleted(id: string, opts: { retireTask?: boolean } = {}): Promise<void> {
  if (!apiMode()) {
    local.confirmPublishDeleted(id, opts);
    return;
  }
  await apiV1.confirmPublishDeleted(id, opts);
}

export async function addMetricEntry(entry: MetricEntry): Promise<void> {
  if (!apiMode()) {
    local.addMetricEntry(entry);
    return;
  }
  await apiV1.addMetricEntry(entry);
}

/** 某个账号的历史快照(升序);账号趋势图用(docs/46 §6) */
export async function listAccountStatSnapshots(accountId: string): Promise<AccountStatSnapshot[]> {
  if (!apiMode()) return local.listAccountStatSnapshots(accountId);
  const { snapshots } = await apiV1.listAccountStatSnapshots(accountId);
  return snapshots;
}

/** 某条作品的指标历史(升序);API 模式读云端,本地模式读本机(docs/46 的趋势图) */
export async function listMetricEntries(recordId: string): Promise<MetricEntry[]> {
  if (!apiMode()) return local.listMetricEntries(recordId);
  const { entries } = await apiV1.listMetricEntries(recordId);
  return entries;
}

export async function listPublishOverview(): Promise<PublishOverviewItem[]> {
  if (!apiMode()) return local.listPublishOverview();
  const { overview } = await apiV1.listPublishOverview();
  return overview.map(item => {
    if (!item.latestMetric?.collection) return item;
    const metric: MetricEntry = { ...item.latestMetric, retainedMetrics: { ...item.latestMetric.retainedMetrics } };
    for (const key of ['views', 'likes', 'comments', 'favorites'] as const) {
      const sample = metric.collection?.metrics[key];
      if (sample && typeof sample.value === 'number' && Number.isFinite(sample.value)) {
        metric[key] = sample.value;
        delete metric.retainedMetrics![key];
      }
    }
    if (!Object.keys(metric.retainedMetrics!).length) delete metric.retainedMetrics;
    return { ...item, latestMetric: metric };
  });
}

// ---- 评审 #177:媒体账号 + 自动发布队列(②段打通平台)----

export async function addMediaAccount(input: Omit<MediaAccount, "id" | "createdAt">): Promise<MediaAccount> {
  if (!apiMode()) return local.addMediaAccount(input);
  const account = await apiV1.addMediaAccount(input);
  return account;
}

export async function listMediaAccounts(scope: "profile" | "all" = "profile"): Promise<MediaAccount[]> {
  if (!apiMode()) return local.listMediaAccounts(scope);
  const { accounts } = await apiV1.listMediaAccounts(scope);
  return accounts;
}

export async function linkMediaAccount(id: string, action: "link" | "default" | "unlink"): Promise<void> {
  if (!["link", "default", "unlink"].includes(action)) throw new Error("关联操作不合法");
  if (!apiMode()) return local.linkMediaAccount(id, action);
  await apiV1.linkMediaAccount(id, action);
}

export async function updateMediaAccount(
  id: string,
  patch: Partial<Omit<MediaAccount, "id" | "profileId" | "createdAt">>,
): Promise<void> {
  if (!apiMode()) {
    local.updateMediaAccount(id, patch);
    return;
  }
  await apiV1.updateMediaAccount(id, patch);
}

/** 真删账号(已停用后用户确认才用,不可恢复)。cookie 文件不自动清 —
 *  调用方在成功后接着调 local.deleteAccountDir(id) / 服务端 DELETE /accounts/:id/cookie。 */
export async function deleteMediaAccount(id: string): Promise<void> {
  if (!apiMode()) {
    local.deleteMediaAccount(id);
    return;
  }
  await apiV1.deleteMediaAccount(id);
}

export async function addPublishJob(input: PublishJobInput): Promise<PublishJob> {
  if (!apiMode()) return local.addPublishJob(input);
  return apiV1.addPublishJob(input);
}

export async function listPublishJobs(): Promise<PublishJob[]> {
  if (!apiMode()) return local.listPublishJobs();
  const { jobs } = await apiV1.listPublishJobs();
  return jobs;
}

export async function listJobsByStatus(statuses: PublishJobStatusName[]): Promise<PublishJob[]> {
  if (!apiMode()) return local.listJobsByStatus(statuses);
  const { jobs } = await apiV1.listJobsByStatus(statuses);
  return jobs;
}

export async function recoverAdapterPublish(id:string,input:AdapterRecovery):Promise<void> {
  if(!apiMode()) {local.recoverAdapterPublish(id,input);return;}
  await apiV1.recoverAdapterPublish(id,input);
}

export async function updatePublishJobStatus(
  id: string,
  patch: Partial<Pick<PublishJob, "status" | "startedAt" | "finishedAt" | "attemptCount" | "lastError" | "publishRecordId" | "scheduledAt">>,
): Promise<void> {
  if (!apiMode()) {
    local.updatePublishJobStatus(id, patch);
    return;
  }
  await apiV1.updatePublishJobStatus(id, patch);
}

export async function deletePublishJob(id: string): Promise<void> {
  if (!apiMode()) {
    local.deletePublishJob(id);
    return;
  }
  await apiV1.deletePublishJob(id);
}

// ---- 周复盘 ----

export async function saveWeeklyReview(review: WeeklyReview): Promise<void> {
  if (!apiMode()) {
    local.saveWeeklyReview(review);
    return;
  }
  await apiV1.saveWeeklyReview(review);
}

export async function listWeeklyReviews(): Promise<WeeklyReview[]> {
  if (!apiMode()) return local.listWeeklyReviews();
  const { reviews } = await apiV1.listWeeklyReviews();
  // 服务端 jsonb 原样透传,同样不可信:归一化后再交给渲染层,
  // 否则坏行会让「AI 周报」页在 .map / .length 上直接抛错白屏。
  return reviews.map((r) => ({ ...r, ...normalizeWeeklyReviewDraft(r) }));
}

// ---- 工作台聚合状态 ----

/** 工作台快照:比 WorkbenchState 多带 30 天计划,供系统提示词组装用 */
export interface WorkbenchSnapshot {
  line: Line | null;
  profile: Profile | null;
  diagnosis: Diagnosis | null;
  strategy: Strategy | null;
  activePlan: { plan: Plan; tasks: PlanTask[] } | null;
}

/**
 * 一次取全工作台状态(issue #37)。
 * API 模式走聚合端点 `GET /workbench/state` —— 逐项取要 5~9 次串行请求,
 * 每次还各跑一遍 withTenant 的租户迁移检查,一条聊天消息就能放大到几十次查询。
 * 本地模式无网络成本,仍逐项读。
 */
export async function getWorkbenchSnapshot(view: "summary" | "snapshot" = "snapshot"): Promise<WorkbenchSnapshot> {
  if (!apiMode()) {
    const profile = local.getActiveProfile();
    const rawStrategy = profile ? local.getLatestStrategy(profile.id) : null;
    const bundle = view === "summary" ? null : local.getActivePlanBundle();
    return {
      line: local.getActiveLine(),
      profile,
      diagnosis: profile ? local.getLatestDiagnosis(profile.id) : null,
      strategy: rawStrategy ? pruneStrategyChannels(rawStrategy) : null,
      activePlan: bundle ? { plan: bundle.plan, tasks: pruneStaleTasks(bundle.tasks) } : null,
    };
  }
  const assertCurrent = workspaceReadContext();
  const state = await apiV1.getState(view);
  assertCurrent();
  local.mirrorActiveProfile(state.profile?.id ?? null);
  return {
    // 聚合端点的 line 只读 kv;与 getActiveLine 对齐:有档案时轨道即档案类型
    line: state.profile ? state.profile.kind : state.line,
    profile: state.profile,
    diagnosis: state.diagnosis,
    // 服务端聚合端点也会清一道;这里再清一次是让「读回来一律清洗」对两种模式都成立,
    // 不必依赖服务端版本(自建部署,客户端与服务端可能不同步)。
    strategy: state.strategy ? pruneStrategyChannels(state.strategy) : null,
    activePlan: state.activePlan ? { plan: state.activePlan.plan, tasks: pruneStaleTasks(state.activePlan.tasks) } : null,
  };
}

export async function resetWorkbench(): Promise<void> {
  if (!apiMode()) {
    local.resetWorkbench();
    return;
  }
  // 兼容尚未升级的服务端：旧 reset 端点只删全局键，漏删登录会话键。
  // 通过已有的会话隔离 KV 接口清空，避免误改其他设备的工作空间。
  const identity = apiV1.getContextKey();
  await changeWorkspace(async () => {
    for (const key of ['active_profile_id', 'active_session_id', 'active_line', 'last_page_text']) {
      if (identity !== apiV1.getContextKey()) throw new Error('登录会话已变化，请重新新建档案');
      await apiV1.setKv(key, '');
    }
  }, null);
  local.resetWorkbench();
}

// ---------- 评审 §3 段:评论与互动(comments)CRUD 门面(roadmap §7) ----------
// API 模式:todo(评审 #185 后续);本期本地模式(M1 / 离线 dogfooding)。

export async function listComments(recordId: string): Promise<Comment[]> {
  return local.listComments(recordId);
}

export async function getComment(commentId: string): Promise<Comment | null> {
  return local.getComment(commentId);
}

/** 当前档案下的全部评论。原名 listAllComments —— 名副其实地返回了所有档案的评论,
 *  档案隔离在这里破了口(评审 #184)。改名是为了让调用点看得出边界。 */
/**
 * 当前档案下的全部评论(跨 record)。
 *
 * API 模式下**本地 publish_records 是空的**(业务数据在服务端),所以「哪些 record
 * 属于当前档案」只能问服务端 —— 拿它的 id 列表再取本地评论。本地模式直接用 join。
 *
 * 之所以放在门面而不是 localRepo:这层判断需要发网络请求,而 localRepo 是同步层。
 */
async function activeProfileRecordIds(): Promise<string[]> {
  return (await listPublishOverview()).map((o) => o.record.id);
}

export async function listCommentsForActiveProfile(): Promise<Comment[]> {
  if (!apiMode()) return local.listCommentsForActiveProfile();
  return local.listCommentsForRecords(await activeProfileRecordIds());
}

export async function addComment(
  input: Omit<Comment, "id" | "createdAt">,
): Promise<Comment> {
  return local.addComment(input);
}

/**
 * 自动采集回来的评论:按 (recordId, platformCommentId) 判重后插入或刷新。
 *
 * 单独开一个入口而不是让调用方自己先查后插,是因为「读评论」是每次都跑的操作,
 * 判重逻辑散在调用点迟早会被漏掉一处 —— 漏掉就是数据翻倍。
 * API 模式同其余评论函数:暂无端点,走本地(见上方总注)。
 */
export async function upsertCommentFromPlatform(
  input: Omit<Comment, "id" | "createdAt" | "source" | "isHighIntent"> & {
    platformCommentId: string;
  },
): Promise<{ action: "inserted" | "updated"; comment: Comment }> {
  return local.upsertCommentFromPlatform(input);
}

export async function updateCommentReply(commentId: string, aiReply: string): Promise<void> {
  local.updateCommentReply(commentId, aiReply);
}

export async function updateCommentHighIntent(
  commentId: string,
  isHighIntent: boolean,
): Promise<void> {
  local.updateCommentHighIntent(commentId, isHighIntent);
}

/** 当前档案下所有已发布内容的聚类(跨 record)—— 评论洞察汇总用 */
export async function listCommentClustersForActiveProfile(): Promise<CommentCluster[]> {
  if (!apiMode()) return local.listCommentClustersForActiveProfile();
  return local.listCommentClustersForRecords(await activeProfileRecordIds());
}

export async function listCommentClusters(recordId: string): Promise<CommentCluster[]> {
  return local.listCommentClusters(recordId);
}

export async function saveCommentClusters(
  recordId: string,
  clusters: Omit<CommentCluster, "id" | "recordId" | "generatedAt">[],
): Promise<void> {
  local.saveCommentClusters(recordId, clusters);
}

// ---------- 评审 §3 段:评论跟进(PR-C)— scheduler 数据面 ----------
// API 模式:todo(评审 #185 后续);本期本地模式,scheduler 入口短路。

export async function listHighIntentUnreplied(
  olderThanMs: number,
  limit = 500,
): Promise<Comment[]> {
  return local.listHighIntentUnreplied(olderThanMs, limit);
}

export async function listPublishRecordChannels(
  recordIds: string[],
): Promise<Map<string, { channel: Channel; profileId: string }>> {
  return local.listPublishRecordChannels(recordIds);
}

export async function addCommentFollowup(
  input: Omit<CommentFollowup, "id" | "appliedAt">,
): Promise<{ inserted: boolean; id: string }> {
  return local.addCommentFollowup(input);
}

export async function listCommentFollowups(commentId: string): Promise<CommentFollowup[]> {
  return local.listCommentFollowups(commentId);
}

export async function listPendingCommentFollowups(): Promise<CommentFollowup[]> {
  return local.listPendingCommentFollowups();
}

export async function applyCommentFollowup(
  followupId: string,
): Promise<{ inserted: boolean; followup: CommentFollowup | null }> {
  return local.applyCommentFollowup(followupId);
}

export async function changePublishSchedule(id: string, at: number | null): Promise<void> {
  if (!apiMode()) {local.changePublishSchedule(id, at);return;}
  await apiV1.changePublishSchedule(id, at);
}

export async function listIndependentCreations(): Promise<PlanTask[]> {
 const profile=await getActiveProfile(); if(!profile)return [];
 return apiMode()?(await apiV1.listCreations()).tasks:local.listPlanTasks(creationScope(profile.id));
}
export async function createIndependentCreation(input: {profileId:string;topic:string;goal:string;channel:PlanTask['channel'];format:PlanTask['format']}): Promise<PlanTask> {
 const profile=await getActiveProfile();
 if(!profile||profile.id!==input.profileId)throw Error('工作空间已切换，请重新打开创作工具');
 if(!input.topic?.trim()||input.topic.length>300||typeof input.goal!=='string'||input.goal.length>4000||!CHANNEL_SELECTABLE_FORMATS[input.channel]?.includes(input.format))throw Error('请填写作品主题和创作形式');
 if(apiMode())return (await apiV1.createIndependent(input)).task;
 const task:PlanTask={...input,id:genId('creation'),planId:creationScope(profile.id),date:'',status:'todo'};
 local.saveIndependentCreation(task);return task;
}
export async function getCreativeTasks(): Promise<PlanTask[]> {
 const [bundle,independent]=await Promise.all([getActivePlanBundle(),listIndependentCreations()]);
 return [...(bundle?.tasks??[]),...independent];
}

export async function renameIndependentCreation(id:string,title:string,onlyIfUntitled=false):Promise<PlanTask> {
 const profile=await getActiveProfile(),task=await getPlanTask(id);
 if(!profile||!task||task.planId!==creationScope(profile.id))throw Error('作品不存在或工作空间已切换');
 if(typeof title!=='string'||!title.trim()||title.length>100)throw Error('作品名称请填写 1–100 个字');
 if(onlyIfUntitled&&!isDefaultCreationTitle(task.topic))return task;
 if(task.status==='generating')throw Error('请等待当前内容生成完成后再改名');
 const updated=apiMode()?(await apiV1.renameCreation({profileId:profile.id,id,title:title.trim(),onlyIfUntitled})).task:local.renameIndependentCreation(id,title.trim());
 emitToRenderer('plan:event',{type:'changed'});return updated;
}
export async function deleteIndependentCreations(ids: string[]): Promise<{ deleted: number }> {
  const profile = await getActiveProfile();
  if (!profile) throw Error("没有活跃工作空间");
  const uniqueIds = Array.from(new Set(ids.filter((id) => typeof id === "string" && id.trim().length > 0))).slice(0, 100);
  if (!uniqueIds.length) return { deleted: 0 };
  const res = apiMode()
    ? await apiV1.deleteCreations({ profileId: profile.id, ids: uniqueIds })
    : local.deleteIndependentCreations(uniqueIds);
  if (res.deleted > 0) emitToRenderer("plan:event", { type: "changed" });
  return res;
}
export async function nameIndependentCreationFromIntent(id:string,intent:string):Promise<void> {
 const task=await getPlanTask(id);
 if(!task||!isIndependentCreation(task)||!isDefaultCreationTitle(task.topic))return;
 const title=creationTitleFromIntent(intent);if(title)await renameIndependentCreation(id,title,true);
}
