import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindChatMirror, closeChatMirror, captureChatMirror, cacheSession, cacheMessage, cachedSessions, cachedMessages, assertChatMirror, replaceCachedSessions, replaceCachedMessages, removeCachedSession } from "./chatMirror";
import { cacheChatMemory, cachedChatMemory } from "./chatMirror";

const state = vi.hoisted(() => ({ base: "https://one.example", generation: 1, token: "token", encryption: true }));
const root = mkdtempSync(join(tmpdir(), "gravity-chat-security-"));
vi.mock("electron", () => ({ app: { getPath: () => root }, safeStorage: {
  isEncryptionAvailable: () => state.encryption,
  getSelectedStorageBackend: () => "keychain",
  encryptString: (text: string) => Buffer.from(text), decryptString: (data: Buffer) => data.toString(),
} }));
vi.mock("../../apiClient", () => ({ apiBaseUrl: () => state.base, getApiToken: () => state.token,
  apiV1: { getContextKey: () => `${state.base}#${state.generation}` },
}));
beforeEach(() => { closeChatMirror(); state.base = "https://one.example"; state.token = "token"; state.generation++; state.encryption = true; });
afterAll(() => { closeChatMirror(); rmSync(root, { recursive: true, force: true }); });

describe("真实 SQLite 聊天镜像隔离", () => {
  it("归档镜像按账号和档案隔离，删除原文同步更新缓存，删除会话级联清理", () => {
    bindChatMirror("memory-alice"); const ctx = captureChatMirror()!;
    cacheSession(ctx, { id: "s", title: "归档", createdAt: 1, profileId: "p" });
    const snapshot = { sessionId: "s", createdAt: 1, memory: { revision: 0, enabled: true, archives: [] },
      messages: [{ id: "m", sessionId: "s", role: "user" as const, content: "私密原文", createdAt: 1 }] };
    cacheChatMemory(ctx, snapshot);
    expect(cachedChatMemory(ctx, "s", "p")?.messages).toHaveLength(1);
    expect(cachedChatMemory(ctx, "s", "other")).toBeNull();
    cacheChatMemory(ctx, { ...snapshot, memory: { ...snapshot.memory, revision: 1 }, messages: [] });
    // 删除前发出的迟到 GET 不得把已经删掉的摘要和原文带回离线副本。
    expect(cacheChatMemory(ctx, snapshot).memory.revision).toBe(1);
    expect(cachedMessages(ctx, "s")).toEqual([]);
    removeCachedSession(ctx, "s");
    expect(cachedChatMemory(ctx, "s", "p")).toBeNull();
    bindChatMirror("memory-bob");
    expect(cachedChatMemory(captureChatMirror()!, "s", "p")).toBeNull();
    expect(() => cacheChatMemory(ctx, snapshot)).toThrow();
  });
  it("相同会话 ID 在不同账号、服务地址下互不覆盖", () => {
    bindChatMirror("alice"); const alice = captureChatMirror()!;
    cacheSession(alice, { id: "same", title: "Alice", createdAt: 1, profileId: "p" });
    cacheMessage(alice, { id: "m", sessionId: "same", role: "user", content: "private", createdAt: 1 });
    bindChatMirror("bob"); const bob = captureChatMirror()!;
    expect(cachedSessions(bob, "p")).toEqual([]);
    expect(cachedMessages(bob, "same")).toEqual([]);
    cacheSession(bob, { id: "same", title: "Bob", createdAt: 1, profileId: "p" });
    bindChatMirror("alice");
    expect(cachedSessions(captureChatMirror()!, "p")[0].title).toBe("Alice");
    state.base = "https://two.example";
    expect(captureChatMirror()).toBeNull();
    bindChatMirror("alice");
    expect(cachedSessions(captureChatMirror()!, "p")).toEqual([]);
  });
  it("登出和切换账号使在途请求持有的旧上下文失效", () => {
    bindChatMirror("alice"); const old = captureChatMirror()!;
    closeChatMirror();
    expect(() => assertChatMirror(old)).toThrow();
    bindChatMirror("bob");
    expect(() => cacheSession(old, { id: "late", title: "late", createdAt: 1 })).toThrow();
    expect(cachedSessions(captureChatMirror()!, null)).toEqual([]);
    state.generation++;
    expect(captureChatMirror()).toBeNull();
  });
  it("删除会话原子级联删除消息；不同档案隔离", () => {
    bindChatMirror("delete-test"); const ctx = captureChatMirror()!;
    cacheSession(ctx, { id: "s", title: "t", createdAt: 1, profileId: "p" });
    cacheMessage(ctx, { id: "m", sessionId: "s", role: "user", content: "x", createdAt: 1 });
    expect(cachedSessions(ctx, "other")).toEqual([]);
    expect(cachedMessages(ctx, "s")).toHaveLength(1);
    removeCachedSession(ctx, "s");
    expect(cachedMessages(ctx, "s")).toEqual([]);
  });
  it("云端列表替换清理已删除会话及旧消息", () => {
    bindChatMirror("refresh"); const ctx = captureChatMirror()!;
    replaceCachedSessions(ctx, "p", [{ id: "s", title: "old", createdAt: 1 }]);
    replaceCachedMessages(ctx, "s", [{ id: "m", sessionId: "s", role: "user", content: "x", createdAt: 1 }]);
    expect(cachedMessages(ctx, "s")).toHaveLength(1);
    replaceCachedMessages(ctx, "s", []);
    expect(cachedMessages(ctx, "s")).toEqual([]);
    replaceCachedSessions(ctx, "p", []);
    expect(cachedSessions(ctx, "p")).toEqual([]);
  });
  it("系统加密不可用时不写明文缓存", () => {
    bindChatMirror("no-encryption"); const ctx = captureChatMirror()!;
    state.encryption = false;
    cacheSession(ctx, { id: "s", title: "secret", createdAt: 1 });
    state.encryption = true;
    expect(cachedSessions(ctx, null)).toEqual([]);
  });
});
