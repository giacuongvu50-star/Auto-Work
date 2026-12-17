import { asc, eq, inArray } from "drizzle-orm";
import { chatMemory, chatMessages, chatSessions } from "@gravity/core/db";
import {
  applyMemoryCommand, archiveCandidates, contextCost, emptyChatMemory, liveMessages,
  messageFingerprint, nextArchiveAt, parseViewContext,
  type ChatMemorySnapshot, type MemoryCommand,
} from "@gravity/core";
import { apiMode, apiV1, ApiUnavailableError } from "../../apiClient";
import { assertChatMirror, captureChatMirror, cacheChatMemory, cachedChatMemory } from "./chatMirror";
import { getActiveProfileId } from "../../localRepo";
import { getDb } from "../../storage";

export type MemoryView = ChatMemorySnapshot & { offline?: boolean; error?: string };
export function chatMemoryContext(): string {
  return JSON.stringify([apiMode() ? apiV1.getContextKey() : "local", getActiveProfileId()]);
}
export function sameMemoryAccount(before: string, after: string): boolean {
  return JSON.parse(before)[0] === JSON.parse(after)[0];
}
function localSnapshot(sessionId: string): ChatMemorySnapshot {
  const db = getDb();
  const session = db.select().from(chatSessions).where(eq(chatSessions.id, sessionId)).get();
  if (!session || session.profileId !== getActiveProfileId()) throw new Error("会话不存在或不属于当前档案");
  const row = db.select().from(chatMemory).where(eq(chatMemory.sessionId, sessionId)).get();
  return { sessionId, createdAt: session.createdAt,
    memory: row ? JSON.parse(row.data) : emptyChatMemory(),
    messages: db.select().from(chatMessages).where(eq(chatMessages.sessionId, sessionId))
      .orderBy(asc(chatMessages.createdAt), asc(chatMessages.id)).all()
      .map(m => ({ ...m, toolName: m.toolName ?? undefined, viewContext: parseViewContext(m.viewContext) })),
  };
}
export async function readChatMemory(sessionId: string, allowOffline = false): Promise<MemoryView> {
  if (!apiMode()) return localSnapshot(sessionId);
  const context = captureChatMirror();
  assertChatMirror(context);
  const profileId = getActiveProfileId();
  try {
    const snapshot = await apiV1.getChatMemory(sessionId);
    assertChatMirror(context);
    if (profileId !== getActiveProfileId()) throw new Error("当前档案已变化，请刷新");
    return cacheChatMemory(context, snapshot);
  } catch (error) {
    assertChatMirror(context);
    if (profileId !== getActiveProfileId()) throw new Error("当前档案已变化，请刷新");
    if (allowOffline && error instanceof ApiUnavailableError) {
      const cached = cachedChatMemory(context, sessionId, profileId);
      if (cached) return { ...cached, offline: true };
    }
    throw error;
  }
}
export async function mutateChatMemory(sessionId: string, command: MemoryCommand): Promise<MemoryView> {
  if (apiMode()) {
    const context = captureChatMirror();
    assertChatMirror(context);
    const profileId = getActiveProfileId();
    const snapshot = await apiV1.updateChatMemory(sessionId, command);
    assertChatMirror(context);
    if (profileId !== getActiveProfileId()) throw new Error("当前档案已变化，请刷新");
    return cacheChatMemory(context, snapshot);
  }
  const snapshot = localSnapshot(sessionId);
  const result = await applyMemoryCommand(snapshot, command);
  getDb().transaction(tx => {
    const current = localSnapshot(sessionId);
    if (current.memory.revision !== snapshot.memory.revision ||
        JSON.stringify(current.messages) !== JSON.stringify(snapshot.messages)) throw new Error("聊天记录已变化，请重试");
    if (result.deleteIds.length) tx.delete(chatMessages).where(inArray(chatMessages.id, result.deleteIds)).run();
    tx.insert(chatMemory).values({ sessionId, data: JSON.stringify(result.memory) })
      .onConflictDoUpdate({ target: chatMemory.sessionId, set: { data: JSON.stringify(result.memory) } }).run();
  });
  return localSnapshot(sessionId);
}
// 同一进程合并自动检查；跨设备由服务端行锁 + revision + 指纹兜底。
const checking = new Map<string, Promise<MemoryView>>();
export function checkChatMemory(sessionId: string, manual = false): Promise<MemoryView> {
  const context = chatMemoryContext();
  const key = `${context}:${sessionId}`;
  const pending = checking.get(key);
  if (pending) return pending;
  const promise = (async () => {
    const snapshot = await readChatMemory(sessionId);
    const pressure = contextCost(liveMessages(snapshot)) > 24_000;
    if (!manual && (!snapshot.memory.enabled || (Date.now() < nextArchiveAt(snapshot) && !pressure))) return snapshot;
    const candidates = archiveCandidates(snapshot);
    if (!candidates.length) return snapshot;
    const fingerprint = await messageFingerprint(candidates);
    if (context !== chatMemoryContext()) throw new Error("账号或档案已变化，归档已取消");
    return mutateChatMemory(sessionId, { kind: "archive", revision: snapshot.memory.revision,
      messageIds: candidates.map(m => m.id), fingerprint });
  })().finally(() => checking.delete(key));
  checking.set(key, promise);
  return promise;
}
