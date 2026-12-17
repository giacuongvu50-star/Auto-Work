import { createHash } from "node:crypto";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { app, safeStorage } from "electron";
import type { ChatMessage, ChatSession } from "@gravity/core";
import type { ChatMemorySnapshot } from "@gravity/core";
import { apiBaseUrl, apiV1, getApiToken } from "../../apiClient";

export interface MirrorContext { readonly key: string; readonly account: string }
let current: MirrorContext | null = null;
let opened: { account: string; db: Database.Database } | null = null;

/** 只由成功的服务端登录/会话校验调用，绝不从邮箱或旧本地数据推测归属。 */
export function bindChatMirror(userId: string): void {
  closeChatMirror();
  const base = apiBaseUrl();
  if (!base || !getApiToken()) return;
  current = {
    key: apiV1.getContextKey(),
    account: createHash("sha256").update(JSON.stringify([base, userId])).digest("hex"),
  };
}

export function closeChatMirror(): void {
  current = null;
  opened?.db.close();
  opened = null;
}

export function captureChatMirror(): MirrorContext | null {
  return current && getApiToken() && current.key === apiV1.getContextKey() ? current : null;
}

export function assertChatMirror(context: MirrorContext | null): asserts context is MirrorContext {
  if (!context || context !== captureChatMirror()) throw new Error("登录会话或服务地址已变化，请重新登录后读取聊天记录");
}

function database(context: MirrorContext): Database.Database {
  assertChatMirror(context);
  if (opened?.account === context.account) return opened.db;
  const dir = join(app.getPath("userData"), "chat-mirrors", context.account);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const file = join(dir, "mirror.db");
  const db = new Database(file);
  try {
    chmodSync(file, 0o600);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    // 私有缓存格式，与业务库迁移无关。payload 是系统钥匙串加密后的 JSON。
    db.exec(`CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, profile_id TEXT, payload BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, payload BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS memory (session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE, payload BLOB NOT NULL);`);
    opened = { account: context.account, db };
    return db;
  } catch (error) { db.close(); throw error; }
}

function encryptionAvailable(): boolean {
  return safeStorage.isEncryptionAvailable() &&
    !(process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text");
}
function encode(value: unknown): Buffer { return safeStorage.encryptString(JSON.stringify(value)); }
function decode<T>(row: { payload: Buffer }): T { return JSON.parse(safeStorage.decryptString(row.payload)) as T; }

export function cacheSession(context: MirrorContext, session: ChatSession): void {
  assertChatMirror(context);
  if (!encryptionAvailable()) return;
  database(context).prepare("INSERT INTO sessions VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET profile_id=excluded.profile_id,payload=excluded.payload")
    .run(session.id, session.profileId ?? null, encode(session));
}

export function cacheMessage(context: MirrorContext, message: ChatMessage): void {
  assertChatMirror(context);
  if (!encryptionAvailable()) return;
  const db = database(context);
  // 没有已确认归属的会话时不创建孤儿消息。
  if (!db.prepare("SELECT 1 FROM sessions WHERE id=?").get(message.sessionId)) return;
  db.prepare("INSERT INTO messages VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,created_at=excluded.created_at")
    .run(message.id, message.sessionId, message.createdAt, encode(message));
}

/** 服务端确认过的完整列表替换旧快照，避免已删除的会话离线后复活。 */
export function replaceCachedSessions(context: MirrorContext, profileId: string | null, sessions: ChatSession[]): void {
  assertChatMirror(context);
  if (!encryptionAvailable()) return;
  const db = database(context);
  db.transaction(() => {
    const ids = new Set(sessions.map(session => session.id));
    for (const row of db.prepare("SELECT id FROM sessions WHERE profile_id IS ?").all(profileId) as { id: string }[]) {
      if (!ids.has(row.id)) db.prepare("DELETE FROM sessions WHERE id=?").run(row.id);
    }
    for (const session of sessions) cacheSession(context, { ...session, profileId });
  })();
}

export function replaceCachedMessages(context: MirrorContext, sessionId: string, messages: ChatMessage[]): void {
  assertChatMirror(context);
  if (!encryptionAvailable()) return;
  const db = database(context);
  db.transaction(() => {
    db.prepare("DELETE FROM messages WHERE session_id=?").run(sessionId);
    for (const message of messages) cacheMessage(context, { ...message, sessionId });
  })();
}

export function cachedSessions(context: MirrorContext, profileId: string | null): ChatSession[] {
  assertChatMirror(context);
  if (!encryptionAvailable()) return [];
  const rows = database(context).prepare("SELECT payload FROM sessions WHERE profile_id IS ?").all(profileId) as { payload: Buffer }[];
  return rows.map(decode<ChatSession>).sort((a, b) => b.createdAt - a.createdAt);
}

export function cachedMessages(context: MirrorContext, sessionId: string): ChatMessage[] {
  assertChatMirror(context);
  if (!encryptionAvailable()) return [];
  const rows = database(context).prepare("SELECT payload FROM messages WHERE session_id=? ORDER BY created_at,id").all(sessionId) as { payload: Buffer }[];
  return rows.map(decode<ChatMessage>);
}

export function removeCachedSession(context: MirrorContext, sessionId: string): void {
  database(context).prepare("DELETE FROM sessions WHERE id=?").run(sessionId);
}

export function cacheChatMemory(context: MirrorContext, snapshot: ChatMemorySnapshot): ChatMemorySnapshot {
  assertChatMirror(context);
  if (!encryptionAvailable()) return snapshot;
  const db = database(context);
  if (!db.prepare("SELECT 1 FROM sessions WHERE id=?").get(snapshot.sessionId)) return snapshot;
  const previous = db.prepare("SELECT payload FROM memory WHERE session_id=?").get(snapshot.sessionId) as { payload: Buffer } | undefined;
  if (previous) {
    const saved = decode<ChatMemorySnapshot>(previous);
    if (saved.memory.revision > snapshot.memory.revision) return saved;
  }
  db.transaction(() => {
    db.prepare("INSERT INTO memory VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET payload=excluded.payload")
      .run(snapshot.sessionId, encode(snapshot));
    replaceCachedMessages(context, snapshot.sessionId, snapshot.messages);
  })();
  return snapshot;
}
export function cachedChatMemory(context: MirrorContext, sessionId: string, profileId: string | null): ChatMemorySnapshot | null {
  assertChatMirror(context);
  if (!encryptionAvailable()) return null;
  const row = database(context).prepare("SELECT memory.payload FROM memory JOIN sessions ON sessions.id=memory.session_id WHERE memory.session_id=? AND sessions.profile_id IS ?")
    .get(sessionId, profileId) as { payload: Buffer } | undefined;
  return row ? decode<ChatMemorySnapshot>(row) : null;
}
