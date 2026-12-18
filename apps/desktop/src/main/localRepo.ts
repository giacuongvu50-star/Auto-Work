import { accountInProfile } from "./accounts/binding/mediaAccountScope";
import { bodyWithoutMaterialSlots, TASK_STATUS_LABELS, parsePlanRevisions, assertPlanTaskRevisable, type ContentVariant, type PlanTaskRevision } from '@gravity/core';
import { parseTaskMutation, assertTaskManageable, replacementTask, TASK_BUSY_PUBLISH_STATES, type TaskMutation } from '@gravity/core';
import { validatePublishTime, assertScheduleEditable } from '@gravity/core';
import { adapterRecovery, samePublishedWork, type AdapterRecovery } from '@gravity/core';
import { latestAvailableMetric } from "@gravity/core";
import { initialWorkspace, recoveryLine, type WorkspaceStartInput, type WorkspaceStartResult, type RecoverableWorkspace } from "@gravity/core";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import { cleanupAssetFile } from "./assets/library/assetDelete";
import * as t from "@gravity/core/db";
import type {
  Asset,
  AssetKind,
  Channel,
  ChatMessage,
  ChatRole,
  ChatSession,
  Comment as CommentType,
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
  PublishJobPayload,
  PublishJobStatusName,
  PublishOverviewItem,
  PublishRecord,
  Strategy,
  TaskStatus,
  WeeklyReview,
} from "@gravity/core";
import { ASSET_TRASH_MS, genId, parseViewContext, serializeViewContext, type AccountStatSnapshot, type ChatViewContext } from "@gravity/core";
import { apiMode } from "./apiClient";
import { deleteSetting, getDb, getSetting, setSetting } from "./storage";

/** 轻量数据访问层:多档案隔离,所有档案级读写按活跃档案 scoping。 */

const ACTIVE_PROFILE = "active_profile_id";
const ACTIVE_SESSION = "active_session_id";
const ACTIVE_LINE = "active_line";
const LAST_PAGE_TEXT = "last_page_text";
const workspaceSessionKey = (profileId: string) => `${ACTIVE_SESSION}:profile:${profileId}`;
function rememberActiveWorkspaceSession(): void {
  const profileId = getSetting(ACTIVE_PROFILE), sessionId = getSetting(ACTIVE_SESSION);
  if (!profileId || !sessionId) return;
  const session = getDb().select({ id: t.chatSessions.id }).from(t.chatSessions)
    .where(and(eq(t.chatSessions.id, sessionId), eq(t.chatSessions.profileId, profileId))).get();
  if (session) setSetting(workspaceSessionKey(profileId), sessionId);
}

/** 素材回收站保留天数 */

export function getActiveProfileId(): string | null {
  return getSetting(ACTIVE_PROFILE);
}

/**
 * 仅镜像活跃档案指针到本地 KV(不碰业务表)。
 *
 * API 模式下档案的权威在服务端,但**素材文件本体留本地**(技术方案 §3.10),
 * 落盘路径要按 profileId 分目录,而路径决策发生在主进程且必须同步 —— 不能
 * 每次写文件都异步问一次云端。因此在 API 模式的 saveProfile / switchProfile /
 * deleteProfile 之后同步一份指针到本地,与聊天镜像同性质。
 */
export function mirrorActiveProfile(profileId: string | null): void {
  if (profileId) setSetting(ACTIVE_PROFILE, profileId);
  else deleteSetting(ACTIVE_PROFILE);
}

// ---- 轨道 ----

export function getActiveLine(): Line | null {
  // 优先取活跃档案的 kind;若档案是 default 合成占位(无 kind),
  // 兜底 active_line KV(PR #113 🟠 #1)
  const profile = getActiveProfile();
  if (profile?.kind === "product" || profile?.kind === "personal") return profile.kind;
  const v = getSetting(ACTIVE_LINE);
  return v === "product" || v === "personal" ? v : null;
}

export function setActiveLine(line: Line): void {
  setSetting(ACTIVE_LINE, line);
}

// ---- 档案 ----

export function saveProfile(profile: Profile): void {
  const db = getDb();
  const existing = db.select().from(t.profiles).where(eq(t.profiles.id, profile.id)).get();
  const isNew = !existing;
  if (existing) {
    db.update(t.profiles)
      .set({ kind: profile.kind, data: profile as unknown as Record<string, unknown>, updatedAt: profile.updatedAt })
      .where(eq(t.profiles.id, profile.id))
      .run();
  } else {
    db.insert(t.profiles)
      .values({
        id: profile.id,
        kind: profile.kind,
        data: profile as unknown as Record<string, unknown>,
        createdAt: profile.createdAt,
        updatedAt: profile.updatedAt,
      })
      .run();
  }
  setSetting(ACTIVE_PROFILE, profile.id);
  // 新档案收养当前未归属会话(建档期会话 profile_id 为 null)
  // 必须加 isNull(profileId) 条件:活跃会话可能已归属另一档案(切走再切回),
  // 仅按 sessionId 匹配会夺走其他档案的会话(PR #113 review 🔴)
  if (isNew) {
    const sessionId = getSetting(ACTIVE_SESSION);
    if (sessionId) {
      db
        .update(t.chatSessions)
        .set({ profileId: profile.id })
        .where(and(eq(t.chatSessions.id, sessionId), isNull(t.chatSessions.profileId)))
        .run();
    }
  }
}

export function listProfiles(): Profile[] {
  return getDb()
    .select()
    .from(t.profiles)
    .where(isNull(t.profiles.deletedAt))
    .orderBy(asc(t.profiles.createdAt))
    .all()
    .map((row) => {
      // 重建为完整对象,过滤迁移里插的 ghost default 档案(无 id / kind;PR #113 🟠 #2)
      const data = (row.data ?? {}) as Record<string, unknown>;
      if (typeof data.id !== "string" || typeof data.kind !== "string") {
        return null;
      }
      return { ...(data as unknown as Profile), id: row.id, kind: row.kind };
    })
    .filter((p): p is Profile => p !== null);
}

/** 列出归档中的档案(M2 回收站 UI 用);按归档时间倒序,最新归档在前 */
export function listArchivedProfiles(): Array<Profile & { deletedAt: number }> {
  return getDb()
    .select()
    .from(t.profiles)
    .where(isNotNull(t.profiles.deletedAt))
    .orderBy(desc(t.profiles.deletedAt))
    .all()
    .map((row) => {
      const data = (row.data ?? {}) as Record<string, unknown>;
      if (typeof data.id !== "string" || typeof data.kind !== "string") {
        return null;
      }
      return {
        ...(data as unknown as Profile),
        id: row.id,
        kind: row.kind,
        deletedAt: row.deletedAt,
      };
    })
    .filter((p): p is Profile & { deletedAt: number } => p !== null);
}

/** 归档档案(软删):仅置 deletedAt 时间戳,不动相关数据(诊断/策略/计划/会话等);
 * 还原时直接清 deletedAt,数据原样回来。 */
export function archiveProfile(profileId: string): void {
  const row = getDb().select().from(t.profiles).where(eq(t.profiles.id, profileId)).get();
  if (!row) throw new Error("档案不存在");
  const now = Date.now();
  getDb()
    .update(t.profiles)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(t.profiles.id, profileId))
    .run();
  // 归档的是活跃档案:清活跃指针 + active_line(同硬删的清理)
  if (getActiveProfileId() === profileId) {
    deleteSetting(ACTIVE_PROFILE);
    deleteSetting(ACTIVE_SESSION);
    deleteSetting(ACTIVE_LINE);
    deleteSetting(LAST_PAGE_TEXT);
  }
}

/** 还原归档档案:清 deletedAt 即可,数据原样恢复 */
export function restoreProfile(profileId: string): void {
  const row = getDb().select().from(t.profiles).where(eq(t.profiles.id, profileId)).get();
  if (!row) throw new Error("档案不存在");
  if (row.deletedAt == null) return; // 已是非归档态,幂等
  getDb()
    .update(t.profiles)
    .set({ deletedAt: null, updatedAt: Date.now() })
    .where(eq(t.profiles.id, profileId))
    .run();
}

export function switchProfile(profileId: string): void {
  const row = getDb().select().from(t.profiles).where(eq(t.profiles.id, profileId)).get();
  if (!row) throw new Error("档案不存在");
  rememberActiveWorkspaceSession();
  setSetting(ACTIVE_PROFILE, profileId);
  const remembered = getSetting(workspaceSessionKey(profileId));
  const savedSession = remembered ? getDb().select().from(t.chatSessions)
    .where(and(eq(t.chatSessions.id, remembered), eq(t.chatSessions.profileId, profileId))).get() : undefined;
  const session = savedSession ?? getDb()
    .select()
    .from(t.chatSessions)
    .where(eq(t.chatSessions.profileId, profileId))
    .orderBy(desc(t.chatSessions.createdAt))
    .limit(1)
    .get();
  if (session) { setSetting(ACTIVE_SESSION, session.id); setSetting(workspaceSessionKey(profileId), session.id); }
  else deleteSetting(ACTIVE_SESSION);
  deleteSetting(LAST_PAGE_TEXT);
}

/** 永久清除档案(从归档或活跃):硬删 DB 行 + 关联业务数据 + 素材文件目录。
 * 用户面通常用 archiveProfile(软删 / 回收站);purgeProfile 仅在回收站
 * 「永久删除」按钮 或 15 天过期时被调用。 */
export function purgeProfile(profileId: string): void {
  const db = getDb();
  // 1. 事务内同步清理数据库(PR #113 🟠 #3);
  // 任何一条 DELETE 抛错 → 全部回滚,不会有半删状态留下坏条目
  const ownedAssets = db
    .select({ id: t.assets.id, filePath: t.assets.filePath })
    .from(t.assets)
    .where(eq(t.assets.profileId, profileId))
    .all();
  const filePaths = ownedAssets
    .map((r) => r.filePath)
    .filter((p): p is string => typeof p === "string" && p.length > 0);

  db.transaction((tx) => {
    const sessionIds = tx
      .select({ id: t.chatSessions.id })
      .from(t.chatSessions)
      .where(eq(t.chatSessions.profileId, profileId))
      .all()
      .map((r) => r.id);
    if (sessionIds.length) {
      tx.delete(t.chatMemory).where(inArray(t.chatMemory.sessionId, sessionIds)).run();
      tx.delete(t.chatMessages).where(inArray(t.chatMessages.sessionId, sessionIds)).run();
    }
    tx.delete(t.diagnoses).where(eq(t.diagnoses.profileId, profileId)).run();
    tx.delete(t.strategies).where(eq(t.strategies.profileId, profileId)).run();
    tx.delete(t.plans).where(eq(t.plans.profileId, profileId)).run();
    tx.delete(t.planTasks).where(eq(t.planTasks.profileId, profileId)).run();
    tx.delete(t.contents).where(eq(t.contents.profileId, profileId)).run();
    tx.delete(t.assets).where(eq(t.assets.profileId, profileId)).run();
    tx.delete(t.publishRecords).where(eq(t.publishRecords.profileId, profileId)).run();
    tx.delete(t.metricEntries).where(eq(t.metricEntries.profileId, profileId)).run();
    tx.delete(t.weeklyReviews).where(eq(t.weeklyReviews.profileId, profileId)).run();
    tx.delete(t.chatSessions).where(eq(t.chatSessions.profileId, profileId)).run();
    tx.delete(t.profiles).where(eq(t.profiles.id, profileId)).run();
  });

  // 只清理已登记的常规素材；不递归删除可能包含外部文件的目录。
  for (const p of filePaths) cleanupAssetFile(p);

  // 若删的是当前活跃档案,清活跃指针 + active_line(PR #113 🟠 #4)
  if (getActiveProfileId() === profileId) {
    deleteSetting(ACTIVE_PROFILE);
    deleteSetting(ACTIVE_SESSION);
    deleteSetting(ACTIVE_LINE);
    deleteSetting(LAST_PAGE_TEXT);
  }
}

/** 兼容旧名(PR #115 调用):等价于 purgeProfile。M2 起推荐用 archiveProfile / purgeProfile。 */
export const deleteProfile = purgeProfile;

/** 自动清理过期归档(M2 回收站 15 天策略):列出 deletedAt 早于阈值的档案,逐个 purge。
 * 应在 app 启动时由 index.ts 调一次,避免堆积。 */
export function purgeExpiredArchivedProfiles(maxAgeDays: number): number {
  const cutoff = Date.now() - maxAgeDays * 86400_000;
  const expired = getDb()
    .select({ id: t.profiles.id })
    .from(t.profiles)
    .where(and(isNotNull(t.profiles.deletedAt), lt(t.profiles.deletedAt, cutoff)))
    .all();
  for (const row of expired) {
    try {
      purgeProfile(row.id);
    } catch (err) {
      // 单条失败不影响其他;记录错误继续
      console.error(`[gravity] 清理过期档案失败 ${row.id}:`, err);
    }
  }
  return expired.length;
}

export function discardUnconfirmedStrategy(profileId: string): void {
  getDb()
    .delete(t.strategies)
    .where(and(eq(t.strategies.profileId, profileId), isNull(t.strategies.confirmedAt)))
    .run();
}

export function getActiveProfile(): Profile | null {
  const id = getSetting(ACTIVE_PROFILE);
  if (!id) return null;
  const row = getDb().select().from(t.profiles).where(eq(t.profiles.id, id)).get();
  return row ? (row.data as unknown as Profile) : null;
}

export function clearActiveProfile(): void {
  deleteSetting(ACTIVE_PROFILE);
  deleteSetting(LAST_PAGE_TEXT);
}

// ---- 落地页文本(最近一次抓取,供诊断引用) ----

export function setLastPageText(text: string): void {
  setSetting(LAST_PAGE_TEXT, text.slice(0, 24000));
}

export function getLastPageText(): string | null {
  return getSetting(LAST_PAGE_TEXT);
}

// ---- 诊断 ----

export function saveDiagnosis(d: Diagnosis): void {
  getDb()
    .insert(t.diagnoses)
    .values({
      id: d.id,
      profileId: d.profileId,
      line: d.line,
      readiness: d.readiness,
      summary: d.summary,
      issues: d.issues,
      trackRecommendations: d.trackRecommendations ?? null,
      createdAt: d.createdAt,
    })
    .run();
}

export function getLatestDiagnosis(profileId: string): Diagnosis | null {
  const row = getDb()
    .select()
    .from(t.diagnoses)
    .where(eq(t.diagnoses.profileId, profileId))
    .orderBy(desc(t.diagnoses.createdAt))
    .limit(1)
    .get();
  if (!row) return null;
  return {
    id: row.id,
    profileId: row.profileId,
    line: row.line,
    readiness: row.readiness as Diagnosis["readiness"],
    summary: row.summary,
    issues: row.issues,
    trackRecommendations: row.trackRecommendations ?? undefined,
    createdAt: row.createdAt,
  };
}

// ---- 策略 ----

export function saveStrategy(s: Strategy): void {
  getDb()
    .insert(t.strategies)
    .values({
      id: s.id,
      profileId: s.profileId,
      kind: s.kind,
      channelPriority: s.channelPriority,
      goals30d: s.goals30d,
      cadence: s.cadence,
      data: s as unknown as Record<string, unknown>,
      confirmedAt: s.confirmedAt ?? null,
      createdAt: s.createdAt,
    })
    .run();
}

/** 编辑已存在策略(用户改完保存)。不重置 confirmedAt — 编辑不改"已确认"状态。
 *  body 是完整 Strategy(不是 partial):前端编辑时把整个对象 PUT 回来,服务端 overwrite,
 *  这样顶层 fields(channelPriority / goals30d / cadence)和 data jsonb 保持一致。
 *  跨档案保护:仅允许改当前档案的策略;不存在或不属于当前档案 → 抛错。 */
export function updateStrategy(id: string, patch: Strategy): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const row = getDb()
    .select()
    .from(t.strategies)
    .where(eq(t.strategies.id, id))
    .get();
  if (!row) throw new Error("策略不存在");
  if (row.profileId !== profileId) throw new Error("策略不属于当前档案");

  if (patch.id !== id || patch.profileId !== row.profileId || patch.kind !== row.kind) {
    throw new Error("不能更改策略标识、所属档案或类型");
  }

  getDb()
    .update(t.strategies)
    .set({
      // 顶层 fields 同步更新(跟 saveStrategy 写入的列保持一致)
      kind: patch.kind,
      channelPriority: patch.channelPriority,
      goals30d: patch.goals30d,
      cadence: patch.cadence,
      // data jsonb 整体覆盖(包含 personas / sellingPoints / topicDirections 等 nested 字段)
      data: { ...patch, createdAt: row.createdAt, confirmedAt: row.confirmedAt ?? undefined },
      // confirmedAt 保留原值(编辑不改"已确认"状态)
      // 注:drizzle update 默认不动未列字段,所以 confirmedAt 自动保留
    })
    .where(eq(t.strategies.id, id))
    .run();
}

export function getLatestStrategy(profileId: string): Strategy | null {
  const row = getDb()
    .select()
    .from(t.strategies)
    .where(eq(t.strategies.profileId, profileId))
    .orderBy(desc(t.strategies.createdAt))
    .limit(1)
    .get();
  if (!row) return null;
  const strategy = row.data as unknown as Strategy;
  return { ...strategy, id: row.id, profileId: row.profileId, kind: row.kind,
    channelPriority: row.channelPriority, goals30d: row.goals30d, cadence: row.cadence,
    createdAt: row.createdAt, confirmedAt: row.confirmedAt ?? undefined } as Strategy;
}

export function confirmStrategy(strategyId: string): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const result = getDb().update(t.strategies).set({ confirmedAt: Date.now() })
    .where(and(eq(t.strategies.id, strategyId), eq(t.strategies.profileId, profileId))).run();
  if (!result.changes) throw new Error("策略不存在");
}

// ---- 会话与消息 ----

export function createSession(title: string): ChatSession {
  const profileId = getActiveProfileId();
  const session: ChatSession = { id: genId("sess"), title, createdAt: Date.now() };
  getDb()
    .insert(t.chatSessions)
    .values({ id: session.id, profileId, title: session.title, createdAt: session.createdAt })
    .run();
  setSetting(ACTIVE_SESSION, session.id);
  if (profileId) setSetting(workspaceSessionKey(profileId), session.id);
  return session;
}

export function getActiveSessionId(): string | null {
  return getSetting(ACTIVE_SESSION);
}

export function ensureActiveSession(): string {
  const existing = getActiveSessionId();
  if (existing) return existing;
  return createSession("对话").id;
}

export function addChatMessage(
  sessionId: string,
  role: ChatRole,
  content: string,
  toolName?: string,
  viewContext?: ChatViewContext,
): ChatMessage {
  const msg: ChatMessage = {
    id: genId("msg"),
    sessionId,
    role,
    content,
    toolName,
    createdAt: Date.now(),
    viewContext,
  };
  getDb()
    .insert(t.chatMessages)
    .values({
      id: msg.id,
      sessionId: msg.sessionId,
      role: msg.role,
      content: msg.content,
      toolName: msg.toolName ?? null,
      createdAt: msg.createdAt,
      // 库里是 JSON 字符串,内存里是对象 —— 序列化只在这一处(docs/43 §2.2)
      viewContext: serializeViewContext(msg.viewContext),
    })
    .run();
  return msg;
}

export function listMessages(sessionId: string): ChatMessage[] {
  return getDb()
    .select()
    .from(t.chatMessages)
    .where(eq(t.chatMessages.sessionId, sessionId))
    .orderBy(asc(t.chatMessages.createdAt))
    .all()
    .map((row) => ({
      id: row.id,
      sessionId: row.sessionId,
      role: row.role,
      content: row.content,
      toolName: row.toolName ?? undefined,
      createdAt: row.createdAt,
      // 老消息是 NULL、手改过的行可能是坏 JSON —— 一律当「没有上下文」,不抛
      viewContext: parseViewContext(row.viewContext),
    }));
}

/** 当前活跃档案的会话列表(按 createdAt desc 倒序,新会话在前) */
export interface SessionMeta {
  id: string;
  title: string;
  createdAt: number;
}

export function listSessions(): SessionMeta[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  return getDb()
    .select()
    .from(t.chatSessions)
    .where(eq(t.chatSessions.profileId, profileId))
    .orderBy(desc(t.chatSessions.createdAt))
    .all()
    .map((row) => ({
      id: row.id,
      title: row.title,
      createdAt: row.createdAt,
    }));
}

/** 切到历史 session(同档案内):更新 ACTIVE_SESSION 指针,后续 chat.history 读这个 */
export function switchSession(sessionId: string): void {
  const row = getDb()
    .select({ id: t.chatSessions.id, profileId: t.chatSessions.profileId })
    .from(t.chatSessions)
    .where(eq(t.chatSessions.id, sessionId))
    .get();
  if (!row) throw new Error("会话不存在");
  // 安全检查:不允许跨档案切换会话(避免越权读别人的对话)
  const activeProfile = getActiveProfileId();
  if (row.profileId !== activeProfile) {
    throw new Error("会话不属于当前档案");
  }
  setSetting(ACTIVE_SESSION, sessionId);
  if (activeProfile) setSetting(workspaceSessionKey(activeProfile), sessionId);
}

export function recoverableWorkspaces(): RecoverableWorkspace[] {
  return getDb().select().from(t.chatSessions).where(isNull(t.chatSessions.profileId)).all()
    .flatMap(session => {
      const messages = listMessages(session.id);
      return messages.some(message => message.role === "user") ? [{
        sessionId: session.id, title: session.title, createdAt: session.createdAt,
        messageCount: messages.length, line: recoveryLine(session.title),
      }] : [];
    });
}

export function createWorkspace(input: WorkspaceStartInput): WorkspaceStartResult {
  return getDb().transaction(() => {
    const key = `workspace-create:${input.requestId}`;
    const stored = getSetting(key);
    const previous = stored ? JSON.parse(stored) as WorkspaceStartInput & { profileId: string; sessionId: string } : null;
    if (previous && (previous.line !== input.line || previous.recoverySessionId !== input.recoverySessionId)) throw new Error("请勿将同一创建请求用于不同工作空间");
    if (previous) {
      const profile = listProfiles().find(profile => profile.id === previous.profileId);
      const session = getDb().select().from(t.chatSessions).where(and(eq(t.chatSessions.id, previous.sessionId), eq(t.chatSessions.profileId, previous.profileId))).get();
      if (!profile || !session) throw new Error("工作空间已归档或删除，请从列表核对");
      switchProfile(profile.id); switchSession(session.id);
      return { profile, session };
    }
    const draft = initialWorkspace(input, Date.now());
    if (input.recoverySessionId) {
      const session = getDb().select().from(t.chatSessions).where(and(eq(t.chatSessions.id, input.recoverySessionId), isNull(t.chatSessions.profileId))).get();
      if (!session || !listMessages(session.id).some(message => message.role === "user")) throw new Error("该未建档对话不存在或已恢复，请刷新工作空间列表");
      draft.session = { ...session, profileId: draft.profile.id };
    }
    // 不经 saveProfile 的旧孤儿收养逻辑；只关联明确选中的会话。
    getDb().insert(t.profiles).values({ id: draft.profile.id, kind: input.line, data: { ...draft.profile }, createdAt: draft.profile.createdAt, updatedAt: draft.profile.updatedAt }).run();
    if (input.recoverySessionId) getDb().update(t.chatSessions).set({ profileId: draft.profile.id }).where(eq(t.chatSessions.id, draft.session.id)).run();
    else {
      getDb().insert(t.chatSessions).values({ ...draft.session, profileId: draft.profile.id }).run();
      const { id, sessionId, role, content, createdAt } = draft.greeting;
      getDb().insert(t.chatMessages).values({ id, sessionId, role, content, createdAt }).run();
    }
    rememberActiveWorkspaceSession();
    setSetting(ACTIVE_PROFILE, draft.profile.id);
    setSetting(ACTIVE_SESSION, draft.session.id);
    setSetting(ACTIVE_LINE, input.line);
    setSetting(workspaceSessionKey(draft.profile.id), draft.session.id);
    setSetting(key, JSON.stringify({ ...input, profileId: draft.profile.id, sessionId: draft.session.id }));
    deleteSetting(LAST_PAGE_TEXT);
    return { profile: draft.profile, session: draft.session };
  });
}

/**
 * 硬删单个会话及其所有消息(评审 #177):
 * - 一并 DELETE messages,不留孤儿(chatMessages 表无 FK 级联)
 * - 若删的是活跃 session,清 ACTIVE_SESSION 指针(让 ensureActiveSession 兜底建新对话)
 * - 跨档案保护:必须归属当前活跃档案才允许删(防止误删孤儿 session)
 * - 不依赖 getDb().transaction():better-sqlite3 同步 API,DELETE 顺序执行,
 *   任一 throw 后续语句不执行,达到等效事务语义(测试 mock 下 transaction 不存在)。
 */
export function deleteSession(sessionId: string): void {
  const activeProfileId = getActiveProfileId();
  const row = getDb()
    .select({ id: t.chatSessions.id, profileId: t.chatSessions.profileId })
    .from(t.chatSessions)
    .where(eq(t.chatSessions.id, sessionId))
    .get();
  if (!row) throw new Error("会话不存在");
  if (row.profileId !== activeProfileId) {
    throw new Error("会话不属于当前档案");
  }
  // 顺序删:先 messages(无 FK 保护,必须先清),再 session,最后活跃指针
  getDb().delete(t.chatMemory).where(eq(t.chatMemory.sessionId, sessionId)).run();
  getDb().delete(t.chatMessages).where(eq(t.chatMessages.sessionId, sessionId)).run();
  getDb().delete(t.chatSessions).where(eq(t.chatSessions.id, sessionId)).run();
  if (getActiveSessionId() === sessionId) {
    deleteSetting(ACTIVE_SESSION);
  }
}

// ---- 计划与任务 ----

export function savePlan(plan: Plan, tasks: PlanTask[]): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const db = getDb();
  if ((plan.profileId && plan.profileId !== profileId) || tasks.some(task => task.profileId && task.profileId !== profileId)) throw new Error("工作空间已切换，未保存计划");
  if (tasks.some(task => task.planId !== plan.id)) throw new Error("任务不属于当前计划");
  db.transaction(tx => {
    const strategy = tx.select().from(t.strategies).where(and(eq(t.strategies.id, plan.strategyId), eq(t.strategies.profileId, profileId))).get();
    if (!strategy) throw new Error("策略不属于当前工作空间");
    const existing = tx.select().from(t.plans).where(eq(t.plans.id, plan.id)).get();
    if(existing && (existing.profileId !== profileId || existing.strategyId !== plan.strategyId)) throw Error("计划归属不一致");
    tx.insert(t.plans)
      .values({
        id: plan.id,
        strategyId: plan.strategyId,
        profileId,
        startDate: plan.startDate,
        days: plan.days,
        rationale: plan.rationale ?? null,
        createdAt: plan.createdAt,
      })
      .onConflictDoNothing()
      .run();
    for (const task of tasks) {
      tx.insert(t.planTasks)
        .values({
          id: task.id,
          planId: task.planId,
          profileId,
          date: task.date,
          channel: task.channel,
          format: task.format,
          topic: task.topic,
          angle: task.angle ?? null,
          goal: task.goal,
          status: task.status,
          contentId: task.contentId ?? null,
        })
        .run();
    }
  });
}

/** 向现有计划补一条任务，不重建或覆盖原任务。 */
export function addPlanTask(task: PlanTask): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const plan = getDb().select().from(t.plans).where(eq(t.plans.id, task.planId)).get();
  if (!plan || plan.profileId !== profileId) throw new Error("找不到当前档案的计划");
  getDb().insert(t.planTasks).values({
    id: task.id, planId: task.planId, profileId,
    date: task.date, channel: task.channel, format: task.format,
    topic: task.topic, angle: task.angle ?? null, goal: task.goal,
    status: task.status, contentId: task.contentId ?? null,
  }).run();
}

export function revisePlanTasks(planId: string, profileId: string, updates: PlanTaskRevision[]): void {
  const parsed = parsePlanRevisions(updates);
  getDb().transaction(tx => {
    if (getActiveProfileId() !== profileId || getActivePlanBundle()?.plan.id !== planId) throw new Error("档案或计划已切换，请重新读取");
    for (const update of parsed) {
      const task = tx.select().from(t.planTasks).where(and(eq(t.planTasks.id, update.taskId), eq(t.planTasks.planId, planId), eq(t.planTasks.profileId, profileId))).get();
      if (!task) throw new Error("任务不属于当前计划；本批未保存");
      const jobs = tx.select().from(t.publishJobs).where(eq(t.publishJobs.taskId, task.id)).all();
      const records = tx.select().from(t.publishRecords).where(eq(t.publishRecords.taskId, task.id)).all();
      assertPlanTaskRevisable({ ...task, angle: task.angle ?? undefined, contentId: task.contentId ?? undefined }, update, jobs.some(j => j.status !== 'cancelled') || records.length > 0);
      tx.update(t.planTasks).set(update.changes).where(eq(t.planTasks.id, task.id)).run();
    }
  });
}

export function getLatestPlan(strategyId: string): Plan | null {
  const profileId = getActiveProfileId();
  if (!profileId) return null;
  const row = getDb()
    .select()
    .from(t.plans)
    .where(and(eq(t.plans.strategyId, strategyId), eq(t.plans.profileId, profileId)))
    .orderBy(desc(t.plans.createdAt))
    .limit(1)
    .get();
  if (!row) return null;
  return {
    id: row.id,
    strategyId: row.strategyId,
    startDate: row.startDate,
    days: row.days,
    rationale: row.rationale ?? undefined,
    createdAt: row.createdAt,
  };
}

function mapTaskRow(row: typeof t.planTasks.$inferSelect): PlanTask {
  return {
    id: row.id,
    profileId: row.profileId ?? undefined,
    workflowStartedAt: row.workflowStartedAt,
    planId: row.planId,
    date: row.date,
    channel: row.channel,
    format: row.format,
    topic: row.topic,
    angle: row.angle ?? undefined,
    goal: row.goal,
    status: row.status,
    contentId: row.contentId ?? undefined,
  };
}

export function listPlanTasks(planId: string): PlanTask[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  return getDb()
    .select()
    .from(t.planTasks)
    .where(and(eq(t.planTasks.planId, planId), eq(t.planTasks.profileId, profileId)))
    .orderBy(asc(t.planTasks.date))
    .all()
    .map(mapTaskRow);
}

export function getPlanTask(taskId: string): PlanTask | null {
  const profileId = getActiveProfileId();
  if (!profileId) return null;
  const row = getDb().select().from(t.planTasks).where(and(eq(t.planTasks.id, taskId), eq(t.planTasks.profileId, profileId))).get();
  return row ? mapTaskRow(row) : null;
}

export function setTaskStatus(taskId: string, status: TaskStatus, contentId?: string): void {
  if (!Object.hasOwn(TASK_STATUS_LABELS, status)) throw new Error("任务状态不合法");
  const profileId = getActiveProfileId();
  if (!profileId) return;
  const task = getPlanTask(taskId);
  if (!task) return;
  const patch: { status: TaskStatus; contentId?: string } = { status };
  if (contentId !== undefined) {
    const content = getDb().select().from(t.contents).where(and(eq(t.contents.id, contentId), eq(t.contents.profileId, profileId))).get();
    if (!content || content.taskId !== taskId || content.channel !== task.channel) throw new Error("内容不属于该任务");
    patch.contentId = contentId;
  }
  getDb().update(t.planTasks).set(patch).where(and(eq(t.planTasks.id, taskId), eq(t.planTasks.profileId, profileId))).run();
}

/** 旧计划知乎问答 → 长文；与 API 服务端同一规则：只改 answer，清素材占位。 */
export function repairLegacyZhihuAnswer(taskId: string): { contentId: string | null } {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  return getDb().transaction(tx => {
    const task = tx.select().from(t.planTasks).where(and(eq(t.planTasks.id, taskId), eq(t.planTasks.profileId, profileId))).get();
    if (!task) throw new Error("任务不存在");
    if (task.channel !== "zhihu" || task.format !== "answer") throw new Error("只有知乎问答任务可以改为长文");
    if (["published", "skipped", "generating"].includes(task.status)) throw new Error("当前任务状态不能改为长文");
    if (task.contentId) {
      const content = tx.select().from(t.contents).where(and(eq(t.contents.id, task.contentId), eq(t.contents.profileId, profileId), eq(t.contents.taskId, task.id))).get();
      if (content) {
        const variants = (content.variants as ContentVariant[]).map(variant => {
          const { materialImages: _removed, ...rest } = variant;
          return { ...rest, body: bodyWithoutMaterialSlots(rest.body) };
        });
        tx.update(t.contents).set({ format: "article", variants }).where(and(eq(t.contents.id, content.id), eq(t.contents.profileId, profileId))).run();
      }
    }
    tx.update(t.planTasks).set({ format: "article" }).where(and(eq(t.planTasks.id, task.id), eq(t.planTasks.profileId, profileId))).run();
    return { contentId: task.contentId ?? null };
  });
}

/** 单条删除/换题在同一事务完成；保留素材、原稿及发布记录。 */
export function mutateSingleTask(raw: TaskMutation): { taskId?: string } {
  const input = parseTaskMutation(raw);
  if (getActiveProfileId() !== input.profileId) throw Error('工作空间已切换，请重新打开任务');
  return getDb().transaction(tx => {
    const task = tx.select().from(t.planTasks).where(and(eq(t.planTasks.id, input.taskId), eq(t.planTasks.profileId, input.profileId))).get();
    if (!task) throw Error('任务不存在，请刷新列表');
    const publishing = tx.select({ id: t.publishJobs.id }).from(t.publishJobs).where(and(eq(t.publishJobs.taskId, task.id), eq(t.publishJobs.profileId, input.profileId), inArray(t.publishJobs.status, TASK_BUSY_PUBLISH_STATES))).get();
    assertTaskManageable(mapTaskRow(task), input, !!publishing);
    if (input.replacement) tx.insert(t.planTasks).values(replacementTask(mapTaskRow(task), input) as typeof t.planTasks.$inferInsert).run();
    tx.delete(t.planTasks).where(and(eq(t.planTasks.id, task.id), eq(t.planTasks.profileId, input.profileId))).run();
    return input.replacement ? { taskId: input.replacement.id } : {};
  });
}

/** 清空当前档案下某计划的任务，保留计划本身。无匹配计划时返回 0。 */
export function clearPlanTasks(planId: string): number {
  const profileId = getActiveProfileId();
  if (!profileId) return 0;
  // 校验 plan 属于当前档案(防止别的档案的 planId 误删)
  const planRow = getDb()
    .select({ profileId: t.plans.profileId })
    .from(t.plans)
    .where(eq(t.plans.id, planId))
    .get();
  if (!planRow || planRow.profileId !== profileId) return 0;
  return getDb().delete(t.planTasks).where(eq(t.planTasks.planId, planId)).run().changes;
}

export function getActivePlanBundle(): { plan: Plan; tasks: PlanTask[] } | null {
  const profile = getActiveProfile();
  if (!profile) return null;
  const strategy = getLatestStrategy(profile.id);
  if (!strategy) return null;
  const plan = getLatestPlan(strategy.id);
  if (!plan) return null;
  return { plan, tasks: listPlanTasks(plan.id) };
}

// ---- 生成内容 ----

export function saveContent(content: GeneratedContent): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  getDb()
    .insert(t.contents)
    .values({
      id: content.id,
      taskId: content.taskId ?? null,
      profileId,
      channel: content.channel,
      format: content.format,
      variants: content.variants,
      usedAssetIds: content.usedAssetIds,
      compliance: content.compliance ?? null,
      createdAt: content.createdAt,
    })
    .run();
}

export function updateContent(contentId: string, patch: { variants: GeneratedContent["variants"]; usedAssetIds?: string[] }): void {
  const res = getDb().update(t.contents).set(patch).where(eq(t.contents.id, contentId)).run();
  // 与 API 模式的 404 对齐:影响 0 行说明内容已被新一轮生成取代,
  // 静默返回会让用户一边丢编辑一边看到「修改已保存」(issue #59)
  if (res.changes === 0) throw new Error("内容不存在或已被新一轮生成取代");
}

export function getContent(contentId: string): GeneratedContent | null {
  const row = getDb().select().from(t.contents).where(eq(t.contents.id, contentId)).get();
  if (!row) return null;
  return {
    id: row.id,
    taskId: row.taskId ?? undefined,
    channel: row.channel,
    format: row.format,
    variants: row.variants,
    usedAssetIds: row.usedAssetIds,
    compliance: row.compliance ?? undefined,
    createdAt: row.createdAt,
  };
}

// ---- 素材 ----

export function listAssets(kind?: AssetKind, opts?: { trash?: boolean }): Asset[] {
  const db = getDb();
  const profileId = getActiveProfileId();
  // 无活跃档案时(建档期 / resetWorkbench 后) → 只看共享素材,
  // 不直接 return [] —— 否则用户上传完后以为自己没存上(PR #113 🟠 #5)
  const conditions = [
    profileId ? or(eq(t.assets.profileId, profileId), isNull(t.assets.profileId)) : isNull(t.assets.profileId),
    opts?.trash ? isNotNull(t.assets.deletedAt) : isNull(t.assets.deletedAt),
  ];
  if (kind) conditions.push(eq(t.assets.kind, kind));
  const rows = db
    .select()
    .from(t.assets)
    .where(and(...conditions))
    .orderBy(desc(t.assets.createdAt))
    .all();
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    type: row.type,
    title: row.title,
    body: row.body ?? undefined,
    filePath: row.filePath ?? undefined,
    channel: row.channel ?? undefined,
    tags: row.tags,
    taskId: row.taskId ?? undefined,
    profileId: row.profileId,
    deletedAt: row.deletedAt,
    createdAt: row.createdAt,
    // 评审 §17 reference videos Phase 1:source / source_meta 反序列化
    // source 是 TEXT default 'user',老行无此列也返 default;source_meta 是 JSON 字符串,反序列化回对象
    source: row.source ?? "user",
    // row.sourceMeta 是 drizzle mode:"json" 反序列化后的对象,但实际 SQLite 存的是 string,
    // 所以强制 unknown → string(JSON.parse 期望 string)→ Asset["sourceMeta"]
    sourceMeta: row.sourceMeta
      ? (JSON.parse(row.sourceMeta as unknown as string) as Asset["sourceMeta"])
      : undefined,
  }));
}

export function addAsset(asset: Asset, opts?: { shared?: boolean }): { inserted: boolean } {
  // 仅显式 shared=true 允许 profile_id = NULL(用户主动选共享);
  // 其他情况必须有活跃档案(profileId=null 会让 listAssets 把它当共享展示,
  // 但用户没主动选过 → 静默变共享误导),与其他写入方对齐(PR #114 🟠 #3)
  const isShared = opts?.shared === true;
  const profileId = isShared ? null : getActiveProfileId();
  if (!isShared && !profileId) {
    throw new Error("没有活跃档案;请先建档或显式 shared=true");
  }
  const result = getDb()
    .insert(t.assets)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .values({
      id: asset.id,
      kind: asset.kind,
      type: asset.type,
      title: asset.title,
      body: asset.body ?? null,
      filePath: asset.filePath ?? null,
      channel: asset.channel ?? null,
      tags: asset.tags,
      taskId: asset.taskId ?? null,
      profileId,
      // 评审 §17 reference videos Phase 1:source / source_meta 持久化
      source: asset.source ?? "user",
      sourceMeta: asset.sourceMeta ? JSON.stringify(asset.sourceMeta) : null,
      createdAt: asset.createdAt,
    } as any)
    .onConflictDoNothing()
    .run();
  if (result.changes) return { inserted: true };
  const existing = getDb().select().from(t.assets).where(eq(t.assets.id,asset.id)).get();
  if (!existing || existing.profileId !== profileId) throw new Error("素材编号冲突，请重新导入");
  if (existing.deletedAt != null) throw new Error("素材已在回收站，请先恢复后再使用");
  return { inserted: false };
}

export function deleteAsset(id: string): void {
  getDb().update(t.assets).set({ deletedAt: Date.now() }).where(eq(t.assets.id, id)).run();
}

export function restoreAsset(id: string): void {
  getDb().update(t.assets).set({ deletedAt: null }).where(eq(t.assets.id, id)).run();
}

/** 立即永久删除单个素材:删行 + unlink 文件本体。区别于 deleteAsset(只软删) */
export function purgeAsset(id: string): void {
  const row = getDb()
    .select({ filePath: t.assets.filePath })
    .from(t.assets)
    .where(eq(t.assets.id, id))
    .get();
  cleanupAssetFile(row?.filePath);
  getDb().delete(t.assets).where(eq(t.assets.id, id)).run();
}

/** 回收站条目数(用于侧栏/工作台角标,不加载完整列表) */
export function countTrashedAssets(): number {
  return getDb()
    .select({ id: t.assets.id })
    .from(t.assets)
    .where(isNotNull(t.assets.deletedAt))
    .all().length;
}

export function purgeExpiredAssets(): number {
  const cutoff = Date.now() - ASSET_TRASH_MS;
  const db = getDb();
  const cond = and(isNotNull(t.assets.deletedAt), lt(t.assets.deletedAt, cutoff));
  const rows = db.select({ id: t.assets.id, filePath: t.assets.filePath }).from(t.assets).where(cond).all();
  for (const row of rows) cleanupAssetFile(row.filePath);
  if (rows.length) db.delete(t.assets).where(cond).run();
  return rows.length;
}

export function listContents(): GeneratedContent[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  return getDb()
    .select()
    .from(t.contents)
    .where(eq(t.contents.profileId, profileId))
    .orderBy(desc(t.contents.createdAt))
    .all()
    .map((row) => ({
      id: row.id,
      taskId: row.taskId ?? undefined,
      channel: row.channel,
      format: row.format,
      variants: row.variants,
      usedAssetIds: row.usedAssetIds,
      compliance: row.compliance ?? undefined,
      createdAt: row.createdAt,
    }));
}

/**
 * 硬删除一条生成内容(评审 §3 段:素材库生成内容 tab)。
 *
 * 与素材(Asset)的 15 天回收站不同:生成内容是 AI 文本 + hashtag,**没有文件
 * 本体** —— 删了就是删了,不存在「占磁盘」顾虑。直接 DELETE FROM 即可。
 * 真要 undo 走 task 重生成,所以不做软删。
 */
export function deleteContent(contentId: string): boolean {
  const profileId = getActiveProfileId();
  if (!profileId) return false;
  const result = getDb()
    .delete(t.contents)
    .where(and(eq(t.contents.id, contentId), eq(t.contents.profileId, profileId)))
    .run();
  return result.changes > 0;
}

// ---- 发布记录与数据 ----

export function addPublishRecord(record: PublishRecord): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const account = record.accountId ? getDb().select().from(t.mediaAccounts).where(and(eq(t.mediaAccounts.id, record.accountId), accountInProfile(profileId))).get() : null;
  if (record.accountId && (!account || account.channel !== record.channel)) throw new Error("发布账号与作品渠道不一致");
  if (record.source === "external") {
    if (!account || !record.platformNoteId || record.taskId !== `external:${account.id}:${record.platformNoteId}`) throw new Error("外部作品须关联当前工作空间账号");
  } else {
    const task = getPlanTask(record.taskId);
    if (!task) throw new Error("当前工作空间中没有该任务");
    if (task.channel !== record.channel) throw new Error("发布作品与任务渠道不一致");
  }
  getDb()
    .insert(t.publishRecords)
    .values({
      id: record.id,
      taskId: record.taskId,
      profileId,
      channel: record.channel,
      url: record.url,
      accountId: record.accountId ?? null,
      source: record.source ?? "gravity",
      title: record.title ?? null,
      platformNoteId: record.platformNoteId ?? null,
      utmCampaign: record.utmCampaign ?? null,
      publishedAt: record.publishedAt,
      deletedAt: record.deletedAt ?? null,
      deletionConfirmedBy: record.deletionConfirmedBy ?? null,
      replacesRecordId: record.replacesRecordId ?? null,
      variantId: record.variantId ?? null,
    })
    .run();
}

export function attachPublishRecordAccount(recordId: string, accountId: string, noteId: string): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  getDb().update(t.publishRecords).set({ accountId, platformNoteId: noteId })
    .where(and(eq(t.publishRecords.id, recordId), eq(t.publishRecords.profileId, profileId), isNull(t.publishRecords.accountId))).run();
}

// 评审 #177:媒体账号 + 自动发布队列(②段打通平台)

// ---- 媒体账号 ----

export function addMediaAccount(input: Omit<MediaAccount, "id" | "createdAt">): MediaAccount {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const account: MediaAccount = {
    ...input,
    id: genId("acct"),
    createdAt: Date.now(),
  };
  getDb().insert(t.mediaAccounts).values({
    id: account.id,
    profileId,
    channel: account.channel,
    displayName: account.displayName,
    profileUrl: account.profileUrl ?? null,
    lastHealthCheckAt: account.lastHealthCheckAt ?? null,
    consentAt: account.consentAt ?? null,
    consentVersion: account.consentVersion ?? null,
    consecutiveFailures: account.consecutiveFailures,
    autoDisabled: account.autoDisabled,
    createdAt: account.createdAt,
  }).run();
  return account;
}

export function listMediaAccounts(scope: "profile" | "all" = "profile"): MediaAccount[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  const links = getDb().select().from(t.mediaAccountLinks).where(eq(t.mediaAccountLinks.profileId, profileId)).all();
  return getDb()
    .select()
    .from(t.mediaAccounts)
    .where(scope === "all" ? undefined : accountInProfile(profileId))
    .orderBy(desc(t.mediaAccounts.createdAt))
    .all()
    .map((row) => {
      const link = links.find(link => link.accountId === row.id);
      return {
      id: row.id,
      profileId,
      linkedToProfile: link ? !link.detached : row.profileId === profileId,
      isDefault: link?.isDefault ?? false,
      channel: row.channel,
      displayName: row.displayName,
      profileUrl: row.profileUrl,
      lastHealthCheckAt: row.lastHealthCheckAt,
      consentAt: row.consentAt,
      consentVersion: row.consentVersion ?? null,
      consecutiveFailures: row.consecutiveFailures,
      autoDisabled: Boolean(row.autoDisabled),
      createdAt: row.createdAt,
      // 评审 §3 段:账号级数据快照(nullable,老账号这 5 字段是 undefined,UI 显"—")
      followerCount: row.followerCount ?? null,
      followingCount: row.followingCount ?? null,
      noteCount: row.noteCount ?? null,
      totalLikes: row.totalLikes ?? null,
      lastStatsSyncAt: row.lastStatsSyncAt ?? null,
      };
    });
}

export function updateMediaAccount(id: string, patch: Partial<Omit<MediaAccount, "id" | "profileId" | "createdAt">>): void {
  // 仅允许更新当前档案的账号
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const row = getDb()
    .select({ profileId: t.mediaAccounts.profileId })
    .from(t.mediaAccounts)
    .where(eq(t.mediaAccounts.id, id))
    .get();
  if (!row) throw new Error("账号不存在");
  if (!listMediaAccounts().some(account => account.id === id)) throw new Error("账号不属于当前档案");

  const set: Record<string, unknown> = {};
  if (patch.displayName !== undefined) set.displayName = patch.displayName;
  if (patch.profileUrl !== undefined) set.profileUrl = patch.profileUrl;
  if (patch.lastHealthCheckAt !== undefined) set.lastHealthCheckAt = patch.lastHealthCheckAt;
  if (patch.consentAt !== undefined) set.consentAt = patch.consentAt;
  if (patch.consentVersion !== undefined) set.consentVersion = patch.consentVersion;
  if (patch.consecutiveFailures !== undefined) set.consecutiveFailures = patch.consecutiveFailures;
  if (patch.autoDisabled !== undefined) set.autoDisabled = patch.autoDisabled;
  // 评审 §3 段:账号级数据快照(5 字段,nullable)
  if (patch.followerCount !== undefined) set.followerCount = patch.followerCount;
  if (patch.followingCount !== undefined) set.followingCount = patch.followingCount;
  if (patch.noteCount !== undefined) set.noteCount = patch.noteCount;
  if (patch.totalLikes !== undefined) set.totalLikes = patch.totalLikes;
  if (patch.lastStatsSyncAt !== undefined) set.lastStatsSyncAt = patch.lastStatsSyncAt;
  if (Object.keys(set).length === 0) return;

  getDb().update(t.mediaAccounts).set(set).where(eq(t.mediaAccounts.id, id)).run();

  /**
   * 顺带追加一条历史快照(docs/46 §6)—— 与服务端 PATCH /accounts/:id 同构。
   *
   * 判据是 `lastStatsSyncAt`:它只在"真的读了一次"时出现。只改名字 / 只签同意书的
   * 更新不留快照,否则曲线上会多出与采集无关的点。
   * id 按 账号+时刻 派生 → 同一时刻重复写不会插出两行。
   */
  // `!= null` 而不是 `!== undefined`:显式传 null 是「清掉上次同步时间」,不是一次采集
  const capturedAt = patch.lastStatsSyncAt;
  if (capturedAt != null) {
    getDb()
      .insert(t.accountStatSnapshots)
      .values({
        id: `snap_${id}_${capturedAt}`,
        accountId: id,
        profileId,
        capturedAt,
        followerCount: patch.followerCount ?? null,
        followingCount: patch.followingCount ?? null,
        noteCount: patch.noteCount ?? null,
        totalLikes: patch.totalLikes ?? null,
      })
      .onConflictDoNothing()
      .run();
  }
}

/** 某个账号的历史快照(升序);账号趋势图用(docs/46 §6) */
export function listAccountStatSnapshots(accountId: string): AccountStatSnapshot[] {
  if (!listMediaAccounts().some(account => account.id === accountId)) return [];
  return getDb()
    .select()
    .from(t.accountStatSnapshots)
    .where(eq(t.accountStatSnapshots.accountId, accountId))
    .orderBy(asc(t.accountStatSnapshots.capturedAt))
    .all()
    .map((row) => ({
      id: row.id,
      accountId: row.accountId,
      capturedAt: row.capturedAt,
      followerCount: row.followerCount ?? undefined,
      followingCount: row.followingCount ?? undefined,
      noteCount: row.noteCount ?? undefined,
      totalLikes: row.totalLikes ?? undefined,
    }));
}

/** 真删媒体账号元数据(已停用后用户确认才用,不可恢复)。
 *  仅允许删当前档案的账号;不存在的 id 静默返 ok(对齐 updateMediaAccount 不抛的语义)。
 *  cookie 文件**不**在此清 — 由渲染层在成功后调 accounts:purge-cookie,
 *  原因:部分场景(批量迁移 / 临时下线回收)需要保留 cookie 重新启用。 */
export function deleteMediaAccount(id: string): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const row = getDb()
    .select({ profileId: t.mediaAccounts.profileId })
    .from(t.mediaAccounts)
    .where(eq(t.mediaAccounts.id, id))
    .get();
  if (!row) return; // 不存在静默返 ok(让 caller 不知道 id 是否真存在)
  if (row.profileId !== profileId) throw new Error("账号不属于当前档案");
  const shared = getDb().select().from(t.mediaAccountLinks).where(eq(t.mediaAccountLinks.accountId, id)).all().some(link => !link.detached && link.profileId !== profileId);
  const jobs = getDb().select().from(t.publishJobs).where(eq(t.publishJobs.accountId, id)).all();
  const records = getDb().select().from(t.publishRecords).where(eq(t.publishRecords.accountId, id)).all();
  if (shared || jobs.length || records.length) throw new Error("账号仍有关联档案或发布记录，请使用解除关联保留连接与历史");
  getDb().delete(t.mediaAccountLinks).where(eq(t.mediaAccountLinks.accountId, id)).run();
  getDb().delete(t.mediaAccounts).where(eq(t.mediaAccounts.id, id)).run();
}

/** 不复制连接与 cookie；仅管理当前档案的使用关系。 */
export function linkMediaAccount(id: string, action: "link" | "default" | "unlink"): void {
  if (!["link", "default", "unlink"].includes(action)) throw new Error("关联操作不合法");
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const db = getDb();
  db.transaction(tx => {
    const account = tx.select().from(t.mediaAccounts).where(eq(t.mediaAccounts.id, id)).get();
    if (!account) throw new Error("账号不存在");
    if (action === "unlink" && tx.select().from(t.publishJobs).where(and(eq(t.publishJobs.profileId, profileId), eq(t.publishJobs.accountId, id), inArray(t.publishJobs.status, TASK_BUSY_PUBLISH_STATES))).get()) throw new Error("该账号还有未完成的发布任务，请先到发布台账处理后再解除关联");
    if (action === "default") {
      const peers = tx.select().from(t.mediaAccounts).where(eq(t.mediaAccounts.channel, account.channel)).all();
      tx.update(t.mediaAccountLinks).set({ isDefault: false }).where(and(eq(t.mediaAccountLinks.profileId, profileId), inArray(t.mediaAccountLinks.accountId, peers.map(p => p.id)))).run();
    }
    const row = { id: JSON.stringify([profileId, id]), profileId, accountId: id, isDefault: action === "default", detached: action === "unlink" };
    tx.insert(t.mediaAccountLinks).values(row).onConflictDoUpdate({ target: [t.mediaAccountLinks.profileId, t.mediaAccountLinks.accountId], set: { isDefault: row.isDefault, detached: row.detached } }).run();
  });
}

// ---- 自动发布队列(jobs 与 publish_records 语义分离)----

export function addPublishJob(input: PublishJobInput): PublishJob {
  validatePublishTime(input.scheduledAt);
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const task = getPlanTask(input.taskId);
  if (!task) throw new Error("当前工作空间中没有该任务");
  if (task.status === "skipped") throw new Error("任务已跳过，请先在日历恢复任务");
  const channel = getAccountChannel(input.accountId);
  if (task.channel !== channel) throw new Error("发布账号与任务渠道不一致");
  const job: PublishJob = {
    id: genId("job"),
    taskId: input.taskId,
    profileId,
    accountId: input.accountId,
    channel,
    status: "queued",
    scheduledAt: input.scheduledAt ?? Date.now(),
    startedAt: null,
    finishedAt: null,
    attemptCount: 0,
    lastError: null,
    publishRecordId: null,
    payload: input.payload,
    createdAt: Date.now(),
  };
  getDb().insert(t.publishJobs).values({
    id: job.id,
    taskId: job.taskId,
    profileId,
    accountId: job.accountId,
    channel: job.channel,
    status: job.status,
    scheduledAt: job.scheduledAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    attemptCount: job.attemptCount,
    lastError: job.lastError,
    publishRecordId: job.publishRecordId,
    payload: job.payload,
    createdAt: job.createdAt,
  }).run();
  return job;
}

export function listPublishJobs(): PublishJob[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  return getDb()
    .select()
    .from(t.publishJobs)
    .where(eq(t.publishJobs.profileId, profileId))
    .orderBy(desc(t.publishJobs.scheduledAt))
    .all()
    .map(rowToPublishJob);
}

export function listJobsByStatus(statuses: PublishJobStatusName[]): PublishJob[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  if (statuses.length === 0) return [];
  return getDb()
    .select()
    .from(t.publishJobs)
    .where(and(eq(t.publishJobs.profileId, profileId), inArray(t.publishJobs.status, statuses)))
    .orderBy(asc(t.publishJobs.scheduledAt))
    .all()
    .map(rowToPublishJob);
}

export function recoverAdapterPublish(id: string, input: AdapterRecovery): void {
  getDb().transaction(() => {
    const job = listPublishJobs().find(j=>j.id===id);
    if (!job) throw new Error('发布任务不属于当前工作空间');
    const task = getPlanTask(job.taskId);
    if (!task) throw new Error('当前工作空间中没有该任务');
    const records = listPublishRecordsForTask(job.taskId);
    if(job.status==='published' && input?.confirmed===true && input.outcome==='published' && records.some(r=>r.id===job.publishRecordId && !r.deletedAt && samePublishedWork(job.channel,r.url,input.url)))return;
    const decision = adapterRecovery(job,input);
    if(decision.outcome==='not_published') {
      if (task.status === 'skipped') throw new Error('任务已跳过，请先在日历恢复任务');
      if(getSetting(`publish_receipt:${id}`)||records.some(r=>!r.deletedAt))throw new Error('已有成功凭据或发布记录，请补录作品链接');
      getDb().update(t.publishJobs).set({status:'queued',lastError:null,startedAt:null,finishedAt:null,scheduledAt:Date.now()}).where(eq(t.publishJobs.id,id)).run();
    } else {
      const previous=records.find(r=>!r.deletedAt&&samePublishedWork(job.channel,r.url,decision.record.url)&&r.accountId===job.accountId&&r.channel===job.channel);
      if(!previous)getDb().insert(t.publishRecords).values({...decision.record,profileId:job.profileId}).run();
      getDb().update(t.publishJobs).set({status:'published',publishRecordId:previous?.id??decision.record.id,finishedAt:Date.now(),lastError:null}).where(eq(t.publishJobs.id,id)).run();
      if (task.status !== 'skipped') setTaskStatus(job.taskId,'published');
    }
  });
}

export function updatePublishJobStatus(
  id: string,
  patch: Partial<Pick<PublishJob, "status" | "startedAt" | "finishedAt" | "scheduledAt" | "attemptCount" | "lastError" | "publishRecordId">>,
): void {
  const job = listPublishJobs().find(j=>j.id===id);
  if(!job)throw new Error('发布任务不属于当前工作空间');
  if(job.payload.extension)throw new Error('插件任务只能通过专用接口处理');
  if(patch.status==='uploading' && (job.status!=='queued' || job.scheduledAt>Date.now()))throw new Error('排期已变化，请等待下一轮调度');
  if(patch.status&&patch.status!==job.status&&['waiting_user_action','published'].includes(job.status))throw new Error('请通过发布核对入口处理');
  if (patch.status === 'queued' || patch.status === 'uploading') {
    const task = getPlanTask(job.taskId);
    if (!task) throw new Error('当前工作空间中没有该任务');
    if (task.status === 'skipped') throw new Error('任务已跳过，请先在日历恢复任务');
  }
  const set: Record<string, unknown> = {};
  if (patch.status !== undefined) set.status = patch.status;
  if (patch.startedAt !== undefined) set.startedAt = patch.startedAt;
  if (patch.finishedAt !== undefined) set.finishedAt = patch.finishedAt;
  if (patch.scheduledAt !== undefined) set.scheduledAt = patch.scheduledAt;
  if (patch.attemptCount !== undefined) set.attemptCount = patch.attemptCount;
  if (patch.lastError !== undefined) set.lastError = patch.lastError;
  if (patch.publishRecordId !== undefined) {
    if (patch.publishRecordId !== null) {
      const record = getDb().select({ id: t.publishRecords.id }).from(t.publishRecords).where(and(eq(t.publishRecords.id, patch.publishRecordId), eq(t.publishRecords.profileId, job.profileId), eq(t.publishRecords.taskId, job.taskId), eq(t.publishRecords.channel, job.channel))).get();
      if (!record) throw new Error("作品不属于当前工作空间或发布任务");
    }
    set.publishRecordId = patch.publishRecordId;
  }
  if (Object.keys(set).length === 0) return;
  getDb().update(t.publishJobs).set(set).where(eq(t.publishJobs.id, id)).run();
}

/** 删除队列记录。正在上传或等待平台审核的任务可能已经提交，禁止删除以免丢失回执。 */
export function deletePublishJob(id: string): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const row = getDb()
    .select({ status: t.publishJobs.status })
    .from(t.publishJobs)
    .where(and(eq(t.publishJobs.id, id), eq(t.publishJobs.profileId, profileId)))
    .get();
  if (!row) return;
  if (row.status === "uploading" || row.status === "platform_reviewing") {
    throw new Error("任务正在发布或平台审核中，暂时不能删除");
  }
  getDb()
    .delete(t.publishJobs)
    .where(and(eq(t.publishJobs.id, id), eq(t.publishJobs.profileId, profileId)))
    .run();
}

// ---- helpers ----

function getAccountChannel(accountId: string): import("@gravity/core").Channel {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const row = getDb()
    .select({ channel: t.mediaAccounts.channel })
    .from(t.mediaAccounts)
    .where(and(eq(t.mediaAccounts.id, accountId), accountInProfile(profileId)))
    .get();
  if (!row) throw new Error("账号不存在");
  return row.channel;
}

function rowToPublishJob(row: {
  id: string;
  taskId: string;
  profileId: string;
  accountId: string;
  channel: import("@gravity/core").Channel;
  status: string;
  scheduledAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  attemptCount: number;
  lastError: string | null;
  publishRecordId: string | null;
  payload: PublishJobPayload;
  createdAt: number;
}): PublishJob {
  return {
    id: row.id,
    taskId: row.taskId,
    profileId: row.profileId,
    accountId: row.accountId,
    channel: row.channel,
    status: row.status as PublishJobStatusName,
    scheduledAt: row.scheduledAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    attemptCount: row.attemptCount,
    lastError: row.lastError,
    publishRecordId: row.publishRecordId,
    payload: row.payload,
    createdAt: row.createdAt,
  };
}

export function listPublishRecordsForTask(taskId: string): PublishRecord[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  return getDb()
    .select()
    .from(t.publishRecords)
    .where(and(eq(t.publishRecords.taskId, taskId), eq(t.publishRecords.profileId, profileId)))
    .orderBy(desc(t.publishRecords.publishedAt))
    .all()
    .map((row) => ({
      id: row.id,
      taskId: row.taskId,
      channel: row.channel,
      url: row.url,
      accountId: row.accountId,
      source: row.source,
      title: row.title,
      platformNoteId: row.platformNoteId,
      utmCampaign: row.utmCampaign ?? undefined,
      publishedAt: row.publishedAt,
      deletedAt: row.deletedAt,
      deletionConfirmedBy: row.deletionConfirmedBy,
      replacesRecordId: row.replacesRecordId,
      variantId: row.variantId,
    }));
}

export function confirmPublishDeleted(id: string, opts: { retireTask?: boolean } = {}): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  getDb().transaction(() => {
    const record = getDb().select().from(t.publishRecords).where(and(eq(t.publishRecords.id, id), eq(t.publishRecords.profileId, profileId))).get();
    if (!record) throw new Error("发布记录不存在");
    if (record.source === "external") {
      if (record.deletedAt === null) getDb().update(t.publishRecords).set({ deletedAt: Date.now(), deletionConfirmedBy: "user" }).where(eq(t.publishRecords.id, id)).run();
      return;
    }
    const task = getDb().select().from(t.planTasks).where(and(eq(t.planTasks.id, record.taskId), eq(t.planTasks.profileId, profileId))).get();
    if (!task) throw new Error("对应的日历任务不存在");
    if (record.deletedAt === null) getDb().update(t.publishRecords).set({ deletedAt: Date.now(), deletionConfirmedBy: "user" }).where(eq(t.publishRecords.id, id)).run();
    const otherActive = getDb().select({ id: t.publishRecords.id }).from(t.publishRecords).where(and(eq(t.publishRecords.taskId, record.taskId), eq(t.publishRecords.profileId, profileId), isNull(t.publishRecords.deletedAt))).get();
    if (opts.retireTask) {
      // 「这篇不要了」:任务一起收尾 + 取消还排着的发布(与 API 模式同一个语义,见 docs/41 §2.3)
      getDb().update(t.planTasks).set({ status: "skipped" }).where(eq(t.planTasks.id, task.id)).run();
      getDb().update(t.publishJobs).set({ status: "failed_abandoned", finishedAt: Date.now(), lastError: "任务已标记为「不要了」,这条排队发布已取消" })
        .where(and(eq(t.publishJobs.taskId, task.id), eq(t.publishJobs.profileId, profileId), eq(t.publishJobs.status, "queued"))).run();
    } else if (!otherActive && task.status === "published") getDb().update(t.planTasks).set({ status: "ready" }).where(eq(t.planTasks.id, task.id)).run();
  });
}

/** 评审 #154 真实 dogfooding(2026-08-24):用户可能从 Zhihu / 小红书等
 * 平台自己删内容,本地 record 还在 = 数据不一致。提供手动删除入口
 * 给 UI「清理失效链接」按钮用。级联删 metric_entries。 */
export function deletePublishRecord(id: string): void {
  const profileId = getActiveProfileId();
  if (!profileId) return;
  // 评审 #182 §3:两条 delete 跨调用可能半成功(metrics 删了 records 还在,反之亦然),
  // 事务包裹保证原子性。
  getDb().transaction(() => {
    const record = getDb().select({ id: t.publishRecords.id }).from(t.publishRecords).where(and(eq(t.publishRecords.id, id), eq(t.publishRecords.profileId, profileId))).get();
    if (!record) return;
    getDb().update(t.publishJobs).set({ publishRecordId: null }).where(and(eq(t.publishJobs.publishRecordId, id), eq(t.publishJobs.profileId, profileId))).run();
    getDb().delete(t.metricEntries).where(and(eq(t.metricEntries.publishRecordId, id), eq(t.metricEntries.profileId, profileId))).run();
    getDb().delete(t.publishRecords).where(and(eq(t.publishRecords.id, id), eq(t.publishRecords.profileId, profileId))).run();
  });
}

export function addMetricEntry(entry: MetricEntry): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  const record = getDb().select({ id: t.publishRecords.id }).from(t.publishRecords).where(and(eq(t.publishRecords.id, entry.publishRecordId), eq(t.publishRecords.profileId, profileId))).get();
  if (!record) throw new Error("当前工作空间中没有该作品");
  getDb()
    .insert(t.metricEntries)
    .values({
      id: entry.id,
      publishRecordId: entry.publishRecordId,
      profileId,
      capturedAt: entry.capturedAt,
      data: entry,
    })
    .run();
}

/**
 * 某条作品的指标历史(**升序**)—— 趋势图要的是时间序(docs/46)。
 *
 * 与 `latestMetricFor` 的分工:那个回最后一条(总览用),这个回全部(画变化用)。
 * 作品归属与指标归属均按当前工作空间检查，旧异常关联也不能越界。
 */
export function listMetricEntries(publishRecordId: string): MetricEntry[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  const record = getDb().select({ id: t.publishRecords.id }).from(t.publishRecords).where(and(eq(t.publishRecords.id, publishRecordId), eq(t.publishRecords.profileId, profileId))).get();
  if (!record) return [];
  return getDb()
    .select()
    .from(t.metricEntries)
    .where(and(eq(t.metricEntries.publishRecordId, publishRecordId), eq(t.metricEntries.profileId, profileId)))
    .orderBy(asc(t.metricEntries.capturedAt))
    .all()
    .map((row) => ({ ...(row.data as MetricEntry), id: row.id, publishRecordId: row.publishRecordId, capturedAt: row.capturedAt }));
}

function latestMetricFor(publishRecordId: string): MetricEntry | null {
  return latestAvailableMetric(listMetricEntries(publishRecordId));
}

/** 与服务端 `/publishes/overview` **同一口径**:已确认删除的作品不进总览(历史在任务详情里) */
export function listPublishOverview(): PublishOverviewItem[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  const records = getDb()
    .select()
    .from(t.publishRecords)
    .where(and(eq(t.publishRecords.profileId, profileId), isNull(t.publishRecords.deletedAt)))
    .orderBy(desc(t.publishRecords.publishedAt))
    .all();
  return records.map((row) => ({
    record: {
      id: row.id,
      profileId,
      taskId: row.taskId,
      channel: row.channel,
      url: row.url,
      accountId: row.accountId,
      source: row.source,
      title: row.title,
      platformNoteId: row.platformNoteId,
      utmCampaign: row.utmCampaign ?? undefined,
      publishedAt: row.publishedAt,
      variantId: row.variantId,
    },
    task: getPlanTask(row.taskId),
    latestMetric: latestMetricFor(row.id),
  }));
}

// ---- 周复盘 ----

export function saveWeeklyReview(review: WeeklyReview): void {
  const profileId = getActiveProfileId();
  if (!profileId) throw new Error("没有活跃档案");
  getDb()
    .insert(t.weeklyReviews)
    .values({
      id: review.id,
      profileId,
      weekStart: review.weekStart,
      summary: review.summary,
      findings: review.findings,
      decisions: review.decisions,
      nextWeekFocus: review.nextWeekFocus,
      createdAt: review.createdAt,
    })
    .run();
}

export function listWeeklyReviews(): WeeklyReview[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  return getDb()
    .select()
    .from(t.weeklyReviews)
    .where(eq(t.weeklyReviews.profileId, profileId))
    .orderBy(desc(t.weeklyReviews.createdAt))
    .all()
    .map((row) => ({
      id: row.id,
      weekStart: row.weekStart,
      summary: row.summary,
      findings: row.findings,
      decisions: row.decisions,
      nextWeekFocus: row.nextWeekFocus,
      createdAt: row.createdAt,
    }));
}

// ---- 工作台聚合状态 ----

export function resetWorkbench(): void {
  deleteSetting(ACTIVE_LINE);
  deleteSetting(ACTIVE_PROFILE);
  deleteSetting(ACTIVE_SESSION);
  deleteSetting(LAST_PAGE_TEXT);
}

// ---- 聊天镜像写入(API 模式:云端成功后本地备份,§3.10 数据例外) ----

export function mirrorInsertSession(session: ChatSession): void {
  getDb().insert(t.chatSessions).values(session).run();
}

/** 镜像同步:服务端删 session 成功后清本地备份(消息+会话+活跃指针) */
export function mirrorDeleteSession(sessionId: string): void {
  // 顺序删(同 deleteSession,不依赖 transaction)
  getDb().delete(t.chatMemory).where(eq(t.chatMemory.sessionId, sessionId)).run();
  getDb().delete(t.chatMessages).where(eq(t.chatMessages.sessionId, sessionId)).run();
  getDb().delete(t.chatSessions).where(eq(t.chatSessions.id, sessionId)).run();
  if (getActiveSessionId() === sessionId) {
    deleteSetting(ACTIVE_SESSION);
  }
}

export function mirrorInsertMessage(msg: ChatMessage): void {
  getDb()
    .insert(t.chatMessages)
    .values({
      id: msg.id,
      sessionId: msg.sessionId,
      role: msg.role,
      content: msg.content,
      toolName: msg.toolName ?? null,
      createdAt: msg.createdAt,
    })
    .run();
}

// ---- 全量读取(【过渡期】存量数据搬迁方案 A 用,搬迁稳定后随 migrateLocalData 一并移除) ----

export function listAllProfiles(): Profile[] {
  return getDb()
    .select()
    .from(t.profiles)
    .all()
    .map((row) => row.data as unknown as Profile);
}

export function listAllDiagnoses(): Diagnosis[] {
  return getDb()
    .select()
    .from(t.diagnoses)
    .all()
    .map((row) => ({
      id: row.id,
      profileId: row.profileId,
      line: row.line,
      readiness: row.readiness as Diagnosis["readiness"],
      summary: row.summary,
      issues: row.issues,
      trackRecommendations: row.trackRecommendations ?? undefined,
      createdAt: row.createdAt,
    }));
}

export function listAllStrategies(): Strategy[] {
  return getDb()
    .select()
    .from(t.strategies)
    .all()
    .map((row) => {
      const strategy = row.data as unknown as Strategy;
      return { ...strategy, confirmedAt: row.confirmedAt ?? undefined };
    });
}

export function listAllPlans(): Plan[] {
  return getDb()
    .select()
    .from(t.plans)
    .all()
    .map((row) => ({
      id: row.id,
      strategyId: row.strategyId,
      profileId: row.profileId,
      startDate: row.startDate,
      days: row.days,
      rationale: row.rationale ?? undefined,
      createdAt: row.createdAt,
    }));
}

export function listAllPlanTasks(): PlanTask[] {
  return getDb()
    .select()
    .from(t.planTasks)
    .all()
    .map(mapTaskRow);
}

export function listAllContents(): GeneratedContent[] {
  return getDb()
    .select()
    .from(t.contents)
    .all()
    .map((row) => ({
      id: row.id,
      taskId: row.taskId ?? undefined,
      channel: row.channel,
      format: row.format,
      variants: row.variants,
      usedAssetIds: row.usedAssetIds,
      compliance: row.compliance ?? undefined,
      createdAt: row.createdAt,
    }));
}

export function listAllAssets(): Asset[] {
  return getDb()
    .select()
    .from(t.assets)
    .all()
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      type: row.type,
      title: row.title,
      body: row.body ?? undefined,
      filePath: row.filePath ?? undefined,
      channel: row.channel ?? undefined,
      tags: row.tags,
      taskId: row.taskId ?? undefined,
      // 迁移 bundle 的数据源:profileId 原样带上 —— null(共享素材)与 undefined(旧版
      // bundle 无此字段)对导入端语义不同,折成 undefined 会让共享素材归到当前档案(issue #85)
      profileId: row.profileId,
      deletedAt: row.deletedAt,
      createdAt: row.createdAt,
    }));
}

export function listAllPublishes(): PublishRecord[] {
  return getDb()
    .select()
    .from(t.publishRecords)
    .all()
    .map((row) => ({
      id: row.id,
      taskId: row.taskId,
      channel: row.channel,
      url: row.url,
      utmCampaign: row.utmCampaign ?? undefined,
      publishedAt: row.publishedAt,
      variantId: row.variantId ?? undefined,
    }));
}

export function listAllMetrics(): MetricEntry[] {
  return getDb()
    .select()
    .from(t.metricEntries)
    .all()
    .map((row) => ({ ...(row.data as MetricEntry), id: row.id, publishRecordId: row.publishRecordId, capturedAt: row.capturedAt }));
}

export function listAllReviews(): WeeklyReview[] {
  return getDb()
    .select()
    .from(t.weeklyReviews)
    .all()
    .map((row) => ({
      id: row.id,
      weekStart: row.weekStart,
      summary: row.summary,
      findings: row.findings,
      decisions: row.decisions,
      nextWeekFocus: row.nextWeekFocus,
      createdAt: row.createdAt,
    }));
}

export function listAllChatSessions(): ChatSession[] {
  return getDb().select().from(t.chatSessions).all();
}

export function listAllChatMessages(): ChatMessage[] {
  return getDb()
    .select()
    .from(t.chatMessages)
    .all()
    .map((row) => ({
      id: row.id,
      sessionId: row.sessionId,
      role: row.role,
      content: row.content,
      toolName: row.toolName ?? undefined,
      createdAt: row.createdAt,
    }));
}

/** 本地设备态指针(settings 中的四个键,搬迁时随包上传) */
export function getLocalPointerKv(): Record<string, string> {
  const kv: Record<string, string> = {};
  const line = getSetting(ACTIVE_LINE);
  if (line) kv.active_line = line;
  const profile = getSetting(ACTIVE_PROFILE);
  if (profile) kv.active_profile_id = profile;
  const session = getSetting(ACTIVE_SESSION);
  if (session) kv.active_session_id = session;
  const pageText = getSetting(LAST_PAGE_TEXT);
  if (pageText) kv.last_page_text = pageText;
  return kv;
}

// ---------- 评审 §3 段:评论与互动(comments) CRUD ----------

/**
 * 档案归属:note_comments 不带 profile_id,靠 record_id 间接归属(同
 * chat_messages 靠 session)。所以按档案过滤必须先确认这条 record 属于当前档案 ——
 * 少了这一步,拿到别的档案的 recordId 就能读到那边的评论(评审 #184)。
 * 同文件的 listMediaAccounts 等函数都是先取 getActiveProfileId 再过滤,这里对齐。
 */
function recordBelongsToActiveProfile(recordId: string): boolean {
  const profileId = getActiveProfileId();
  if (!profileId) return false;
  const row = getDb()
    .select({ id: t.publishRecords.id })
    .from(t.publishRecords)
    .where(and(eq(t.publishRecords.id, recordId), eq(t.publishRecords.profileId, profileId)))
    .get();
  if (row !== undefined) return true;

  // 本地查不到有两种可能:① 这条记录确实不属于本档案;② 本地压根没有业务数据。
  //
  // API 模式下业务数据在服务端(技术方案 §3.9),本地 publish_records 是空的 ——
  // 发布列表来自服务端(按账号 + 档案过滤过),而这张表在本地查不到任何东西。
  // 用本地表判定就会把「服务端给过来的记录」一律判成不属于本档案(2026-09-21
  // 实机反馈:手动录入提示「已录入 3 条」、列表却是 0 条 —— 写入没有守卫、
  // 读取有守卫,于是写进去读不出来;自动采集走 upsert,同样被这道关拦住)。
  //
  // 所以本地无该档案数据时**不判定为越权**(无从判定),其余情况维持严格检查,
  // 保住评审 #184 的档案隔离。
  if (!apiMode()) return false;
  const anyLocalRecord = getDb()
    .select({ id: t.publishRecords.id })
    .from(t.publishRecords)
    .where(eq(t.publishRecords.profileId, profileId))
    .limit(1)
    .get();
  return anyLocalRecord === undefined;
}

export function listComments(recordId: string): CommentType[] {
  if (!recordBelongsToActiveProfile(recordId)) return [];
  const rows = getDb()
    .select()
    .from(t.noteComments)
    .where(eq(t.noteComments.recordId, recordId))
    .orderBy(asc(t.noteComments.publishedAt))
    .all();
  return rows.map(rowToComment);
}

export function getComment(commentId: string): CommentType | null {
  const row = getDb()
    .select()
    .from(t.noteComments)
    .where(eq(t.noteComments.id, commentId))
    .get();
  if (!row) return null;
  // 按 id 直取也要过档案这道关,否则拿到别的档案的 commentId 就能读到内容
  if (!recordBelongsToActiveProfile(row.recordId)) return null;
  return rowToComment(row);
}

/**
 * 当前档案下的全部评论(供 comment-followup 调度器扫"高意向 + 未回复")。
 *
 * 原来叫 listAllComments 且真的返回**所有档案**的评论 —— 于是用户在 A 线档案里
 * 工作时,催更调度器会把 B 线档案的评论一并推给他。档案隔离是这个产品的核心前提
 * (A 线推产品 / B 线个人号),不该在这里破口(评审 #184)。
 * 用 innerJoin 而不是先查 records 再 IN:评论量大时前者不会拼出超长 SQL。
 */
export function listCommentsForActiveProfile(): CommentType[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  const rows = getDb()
    .select({ c: t.noteComments })
    .from(t.noteComments)
    .innerJoin(t.publishRecords, eq(t.noteComments.recordId, t.publishRecords.id))
    .where(eq(t.publishRecords.profileId, profileId))
    .orderBy(desc(t.noteComments.publishedAt))
    .all();
  return rows.map((r) => rowToComment(r.c));
}

export function addComment(input: Omit<CommentType, "id" | "createdAt">): CommentType {
  const id = genId("cmt");
  const createdAt = Date.now();
  getDb()
    .insert(t.noteComments)
    .values({
      id,
      recordId: input.recordId,
      platformCommentId: input.platformCommentId ?? null,
      authorId: input.authorId ?? null,
      authorName: input.authorName,
      authorFollowers: input.authorFollowers ?? null,
      content: input.content,
      publishedAt: input.publishedAt,
      likes: input.likes,
      source: input.source,
      isHighIntent: input.isHighIntent,
      aiReply: input.aiReply ?? null,
      clusteredAt: input.clusteredAt ?? null,
      createdAt,
    })
    .run();
  return { id, createdAt, ...input };
}

export function updateCommentReply(commentId: string, aiReply: string): void {
  getDb()
    .update(t.noteComments)
    .set({ aiReply })
    .where(eq(t.noteComments.id, commentId))
    .run();
}

export function updateCommentHighIntent(commentId: string, isHighIntent: boolean): void {
  getDb()
    .update(t.noteComments)
    .set({ isHighIntent, clusteredAt: Date.now() })
    .where(eq(t.noteComments.id, commentId))
    .run();
}

/**
 * 自动采集回来的评论:按 (recordId, platformCommentId) 判重 —— 已存在就只刷新
 * 「平台侧会变的数据」,不存在才插入。返回这次是插了还是更新了。
 *
 * 为什么不能直接用 addComment:读评论是「每次刷新跑一遍」的可重复操作,直接插
 * 每读一次就翻一倍(表上没有唯一约束兜底,靠这里的查-改保证)。
 *
 * 为什么更新时不覆盖整行:`aiReply` / `isHighIntent` / `clusteredAt` 是我们和 LLM
 * 的产出,不能因为「又读了一次」被清掉 —— 那会让用户刚生成的草稿凭空消失。
 * 只刷新平台侧字段:正文、点赞数、昵称、粉丝数。
 *
 * 归属守卫同 listComments(评审 #184):recordId 必须属于当前档案,否则拒绝写入。
 */
export function upsertCommentFromPlatform(
  input: Omit<CommentType, "id" | "createdAt" | "source" | "isHighIntent"> & { platformCommentId: string },
): { action: "inserted" | "updated"; comment: CommentType } {
  if (!recordBelongsToActiveProfile(input.recordId)) {
    throw new Error("该发布记录不属于当前档案,拒绝写入评论");
  }
  const db = getDb();
  const existing = db
    .select({ id: t.noteComments.id })
    .from(t.noteComments)
    .where(
      and(
        eq(t.noteComments.recordId, input.recordId),
        eq(t.noteComments.platformCommentId, input.platformCommentId),
      ),
    )
    .get();

  if (!existing) {
    return { action: "inserted", comment: addComment({ ...input, source: "auto", isHighIntent: false }) };
  }

  db.update(t.noteComments)
    .set({
      content: input.content,
      likes: input.likes,
      authorName: input.authorName,
      authorFollowers: input.authorFollowers ?? null,
    })
    .where(eq(t.noteComments.id, existing.id))
    .run();

  const updated = db.select().from(t.noteComments).where(eq(t.noteComments.id, existing.id)).get();
  // 刚写完又查不到:理论上不可能(同一事务外的并发写)。抛出来比返回 undefined 好查。
  if (!updated) throw new Error("评论更新后读回失败");
  return { action: "updated", comment: rowToComment(updated) };
}

function rowToComment(row: typeof t.noteComments.$inferSelect): CommentType {
  return {
    id: row.id,
    recordId: row.recordId,
    platformCommentId: row.platformCommentId ?? undefined,
    authorId: row.authorId ?? undefined,
    authorName: row.authorName,
    authorFollowers: row.authorFollowers ?? undefined,
    content: row.content,
    publishedAt: row.publishedAt,
    likes: row.likes,
    source: row.source as "auto" | "manual",
    isHighIntent: Boolean(row.isHighIntent),
    aiReply: row.aiReply ?? undefined,
    clusteredAt: row.clusteredAt ?? undefined,
    createdAt: row.createdAt,
  };
}

/**
 * 按给定的 recordId 列表取评论。
 *
 * 给 API 模式用:那条路上「哪些 record 属于当前档案」只有服务端知道(本地
 * publish_records 是空的),所以由门面先问服务端要 id 列表,再用本函数取本地评论。
 * 本地模式不需要它 —— 直接用 listCommentsForActiveProfile 的 join。
 */
export function listCommentsForRecords(recordIds: string[]): CommentType[] {
  if (recordIds.length === 0) return [];
  const rows = getDb()
    .select()
    .from(t.noteComments)
    .where(inArray(t.noteComments.recordId, recordIds))
    .orderBy(desc(t.noteComments.publishedAt))
    .all();
  return rows.map(rowToComment);
}

/** 同 listCommentsForRecords,取聚类 */
export function listCommentClustersForRecords(recordIds: string[]): CommentCluster[] {
  if (recordIds.length === 0) return [];
  const rows = getDb()
    .select()
    .from(t.commentClusters)
    .where(inArray(t.commentClusters.recordId, recordIds))
    .all();
  return rows.map(rowToCommentCluster);
}

/**
 * 当前档案下**所有**已发布内容的聚类(跨 record)。
 *
 * 评论洞察要做跨记录汇总(策略是档案级的,评论是按 record 存的),但聚类没有
 * profile_id 列 —— 与 listCommentsForActiveProfile 同法,靠 innerJoin
 * publish_records 间接归属档案(评审 #184)。
 */
export function listCommentClustersForActiveProfile(): CommentCluster[] {
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  const rows = getDb()
    .select({ c: t.commentClusters })
    .from(t.commentClusters)
    .innerJoin(t.publishRecords, eq(t.commentClusters.recordId, t.publishRecords.id))
    .where(eq(t.publishRecords.profileId, profileId))
    .all();
  return rows.map((r) => rowToCommentCluster(r.c));
}

export function listCommentClusters(recordId: string): CommentCluster[] {
  // 同 listComments:comment_clusters 也靠 record_id 间接归属档案(评审 #184)
  if (!recordBelongsToActiveProfile(recordId)) return [];
  const rows = getDb()
    .select()
    .from(t.commentClusters)
    .where(eq(t.commentClusters.recordId, recordId))
    .orderBy(desc(t.commentClusters.generatedAt))
    .all();
  return rows.map(rowToCommentCluster);
}

export function saveCommentClusters(recordId: string, clusters: Omit<CommentCluster, "id" | "recordId" | "generatedAt">[]): void {
  // 写入侧同样校验:否则拿到别的档案的 recordId 就能往那边塞聚类结果
  if (!recordBelongsToActiveProfile(recordId)) {
    throw new Error("该发布记录不属于当前档案");
  }
  getDb()
    .insert(t.commentClusters)
    .values(
      clusters.map((c) => ({
        id: genId("clu"),
        recordId,
        topic: c.topic,
        count: c.count,
        sampleIds: c.sampleIds,
        sentiment: c.sentiment,
        highIntentCount: c.highIntentCount,
        generatedAt: Date.now(),
      })),
    )
    .run();
}

function rowToCommentCluster(row: typeof t.commentClusters.$inferSelect): CommentCluster {
  return {
    id: row.id,
    recordId: row.recordId,
    topic: row.topic,
    count: row.count,
    sampleIds: row.sampleIds as string[],
    sentiment: row.sentiment as { positive: number; neutral: number; negative: number },
    highIntentCount: row.highIntentCount,
    generatedAt: row.generatedAt,
  };
}

// ---------- 评审 §3 段:评论跟进(PR-C)— scheduler 数据面 ----------
//
//  // 注意:这些函数只在**本地模式**被调用;API 模式由 repo 门面短路(本期未实现
//  // API 端点,后续 PR 补齐后这里要切到走门面,与 publisher / healthCheck 同性质)。

/** 列出「高意向 + 未回复 + 超过 stale 阈值」的评论(PR-C 调度器扫描入口)。
 *  按 publishedAt 升序排(最旧的先处理,避免积压)。
 *  limit 默认 500,避免单 tick 把 deepseek 配额打爆。 */
export function listHighIntentUnreplied(
  olderThanMs: number,
  limit = 500,
): CommentType[] {
  // 必须按当前档案过滤(评审 #186)。
  //
  // 这条驱动的是 commentFollowup 调度器,而 PR-C 之后它不只发提醒 —— 会真的调
  // DeepSeek 生成回复草稿并写回。不过滤的话:用户在 A 线(推产品)工作时,
  // 调度器会拿 B 线(个人号)的评论去消耗额度、把草稿写进另一个档案,
  // 而且每 tick 自动跑、用户不知情。档案隔离是这个产品的核心前提。
  //
  // note_comments 不带 profile_id,靠 record_id 间接归属 —— 用 innerJoin 而不是
  // 先查 records 再 IN:评论量大时前者不会拼出超长 SQL。
  const profileId = getActiveProfileId();
  if (!profileId) return [];
  return getDb()
    .select({ c: t.noteComments })
    .from(t.noteComments)
    .innerJoin(t.publishRecords, eq(t.noteComments.recordId, t.publishRecords.id))
    .where(
      and(
        eq(t.publishRecords.profileId, profileId),
        eq(t.noteComments.isHighIntent, true),
        isNull(t.noteComments.aiReply),
        lt(t.noteComments.publishedAt, olderThanMs),
      ),
    )
    .orderBy(asc(t.noteComments.publishedAt))
    .limit(limit)
    .all()
    .map((r) => rowToComment(r.c));
}

/** 按 recordId 批量取 channel + profileId(给 scheduler 解析 draftReply 通道用)。
 *  返回 Map<recordId, {channel, profileId}>,记录不在则不出现(让调度器跳过)。 */
export function listPublishRecordChannels(
  recordIds: string[],
): Map<string, { channel: Channel; profileId: string }> {
  const map = new Map<string, { channel: Channel; profileId: string }>();
  if (recordIds.length === 0) return map;
  const unique = [...new Set(recordIds)];
  const rows = getDb()
    .select({
      id: t.publishRecords.id,
      channel: t.publishRecords.channel,
      profileId: t.publishRecords.profileId,
    })
    .from(t.publishRecords)
    .where(inArray(t.publishRecords.id, unique))
    .all();
  for (const r of rows) {
    map.set(r.id, { channel: r.channel, profileId: r.profileId });
  }
  return map;
}

/** 插入一条评论跟进草稿。unique index (comment_id, drafted_at_date) 命中时返 inserted=false。
 *  让调度器判定同日不再生成(崩在 tick 中间 / 用户重启 app 都不会重草)。 */
export function addCommentFollowup(
  input: Omit<CommentFollowup, "id" | "appliedAt">,
): { inserted: boolean; id: string } {
  const id = genId("fup");
  const createdAt = Date.now();
  try {
    getDb()
      .insert(t.commentFollowups)
      .values({
        id,
        profileId: input.profileId,
        recordId: input.recordId,
        commentId: input.commentId,
        channel: input.channel,
        draft: input.draft,
        disclaimer: input.disclaimer,
        draftedAt: input.draftedAt,
        draftedAtDate: input.draftedAtDate,
        appliedAt: null,
        createdAt,
      })
      .run();
    return { inserted: true, id };
  } catch (err) {
    // unique index 命中同日去重 —— 让调度器跳过,不发 draft-ready 推送
    if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
      return { inserted: false, id: "" };
    }
    throw err;
  }
}

/** 列指定 comment 的跟进草稿(按 draftedAt desc),供 DataCenter 历史面板用。 */
export function listCommentFollowups(commentId: string): CommentFollowup[] {
  return getDb()
    .select()
    .from(t.commentFollowups)
    .where(eq(t.commentFollowups.commentId, commentId))
    .orderBy(desc(t.commentFollowups.draftedAt))
    .all()
    .map(rowToCommentFollowup);
}

/** 列「待应用」跟进草稿(applied_at IS NULL) —— DataCenter 跟进面板用,按 draftedAt desc */
export function listPendingCommentFollowups(): CommentFollowup[] {
  return getDb()
    .select()
    .from(t.commentFollowups)
    .where(isNull(t.commentFollowups.appliedAt))
    .orderBy(desc(t.commentFollowups.draftedAt))
    .all()
    .map(rowToCommentFollowup);
}

/**
 * PR-F(评审 #185):应用一条跟进草稿 —— 把 comment_followups.draft 写回
 * note_comments.ai_reply + 标记 followup.applied_at。
 *
 * 事务(评审 §3 数据完整性):
 * - 任何一条 UPDATE 失败 → 整笔回滚,note_comments.ai_reply 与 comment_followups.applied_at
 *   不会进入「半应用」不一致状态
 * - 重复调用(同 followupId 二次点「应用」)返 inserted=false(applied_at 已非 null),
 *   让 UI 能识别「已应用」,不重复写 ai_reply
 */
export function applyCommentFollowup(
  followupId: string,
): { inserted: boolean; followup: CommentFollowup | null } {
  const db = getDb();
  let result: { inserted: boolean; followup: CommentFollowup | null } = { inserted: false, followup: null };
  db.transaction((tx) => {
    const row = tx
      .select()
      .from(t.commentFollowups)
      .where(eq(t.commentFollowups.id, followupId))
      .get();
    if (!row) {
      result = { inserted: false, followup: null };
      return;
    }
    if (row.appliedAt != null) {
      // 已应用过 —— 静默返 inserted=false,UI 知道不要再点
      result = { inserted: false, followup: rowToCommentFollowup(row) };
      return;
    }
    const now = Date.now();
    // 1. 写回 note_comments.ai_reply
    tx.update(t.noteComments)
      .set({ aiReply: row.draft })
      .where(eq(t.noteComments.id, row.commentId))
      .run();
    // 2. 标记 followup.applied_at
    tx.update(t.commentFollowups)
      .set({ appliedAt: now })
      .where(eq(t.commentFollowups.id, followupId))
      .run();
    const updated = tx
      .select()
      .from(t.commentFollowups)
      .where(eq(t.commentFollowups.id, followupId))
      .get();
    result = { inserted: true, followup: updated ? rowToCommentFollowup(updated) : null };
  });
  return result;
}

function rowToCommentFollowup(row: typeof t.commentFollowups.$inferSelect): CommentFollowup {
  return {
    id: row.id,
    profileId: row.profileId,
    recordId: row.recordId,
    commentId: row.commentId,
    channel: row.channel,
    draft: row.draft,
    disclaimer: row.disclaimer,
    draftedAt: row.draftedAt,
    draftedAtDate: row.draftedAtDate,
    appliedAt: row.appliedAt,
  };
}

export function changePublishSchedule(id: string, at: number | null): void {
  const job = listPublishJobs().find(j => j.id === id);
  if (!job) throw new Error('发布任务不属于当前工作空间');
  assertScheduleEditable(job);
  if (at === null) { deletePublishJob(id); return; }
  validatePublishTime(at);
  updatePublishJobStatus(id, {scheduledAt: at, lastError: null});
}

export function saveIndependentCreation(task: PlanTask): void {
 const profileId=getActiveProfileId();
 if(!profileId||task.profileId!==profileId||task.planId!==`creation:${profileId}`)throw Error('工作空间已切换');
 getDb().insert(t.planTasks).values({...task,profileId}).run();
}

export function renameIndependentCreation(id:string,title:string):PlanTask {
 const profileId=getActiveProfileId(),task=getPlanTask(id);
 if(!profileId||!task||task.planId!==`creation:${profileId}`)throw Error('作品不存在或工作空间已切换');
 if(task.status==='generating')throw Error('请等待当前内容生成完成后再改名');
 getDb().update(t.planTasks).set({topic:title}).where(and(eq(t.planTasks.id,id),eq(t.planTasks.profileId,profileId))).run();
 return {...task,topic:title};
}

export function deleteIndependentCreations(ids: string[]): { deleted: number } {
  const profileId = getActiveProfileId();
  if (!profileId) throw Error("工作空间已切换");
  const uniqueIds = Array.from(new Set(ids.filter((id) => typeof id === "string" && id.trim().length > 0))).slice(0, 100);
  if (!uniqueIds.length) return { deleted: 0 };
  const scope = `creation:${profileId}`;
  let deleted = 0;
  for (const id of uniqueIds) {
    const task = getPlanTask(id);
    if (!task || task.planId !== scope || task.status === "generating") continue;
    getDb()
      .delete(t.planTasks)
      .where(and(eq(t.planTasks.id, id), eq(t.planTasks.profileId, profileId), eq(t.planTasks.planId, scope)))
      .run();
    deleted += 1;
  }
  return { deleted };
}
