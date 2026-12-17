import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ARCHIVE_INTERVAL } from "@gravity/core";
import * as schema from "@gravity/core/db";
import { applyMigrations } from "../../migrations";
const state = vi.hoisted(() => ({ db: null as any, profile: "p", api: false }));
vi.mock("../../storage", () => ({ getDb: () => state.db }));
vi.mock("../../localRepo", () => ({ getActiveProfileId: () => state.profile }));
vi.mock("../../apiClient", () => ({ apiMode: () => state.api, apiV1: {}, ApiUnavailableError: class extends Error {} }));
vi.mock("./chatMirror", () => ({}));
import { checkChatMemory, mutateChatMemory, readChatMemory } from "./chatMemory";
let sql: Database.Database;
beforeEach(() => {
  sql = new Database(":memory:");
  applyMigrations(sql);
  state.db = drizzle(sql, { schema }); state.profile = "p";
  sql.prepare("INSERT INTO chat_sessions(id,profile_id,title,created_at) VALUES ('s','p','旧对话',?)").run(Date.now() - ARCHIVE_INTERVAL - 1000);
  for (let i = 0; i < 8; i++) sql.prepare("INSERT INTO chat_messages(id,session_id,role,content,created_at) VALUES(?,?,?,?,?)")
    .run(`m${i}`, "s", i % 2 ? "assistant" : "user", "创作反馈", i + 1);
});
afterEach(() => sql.close());
it("启动补归档、重复检查幂等、原文可读", async () => {
  const [a,b] = await Promise.all([checkChatMemory("s"), checkChatMemory("s")]);
  expect(a.memory.archives).toHaveLength(1);
  expect(a).toEqual(b);
  expect((await checkChatMemory("s")).memory.revision).toBe(1);
  expect((await readChatMemory("s")).messages).toHaveLength(8);
});
it("关闭自动整理仍可手动归档，重新打开保留开关", async () => {
  await mutateChatMemory("s", { kind: "configure", revision: 0, enabled: false });
  expect((await checkChatMemory("s")).memory.archives).toEqual([]);
  const archived = await checkChatMemory("s", true);
  expect(archived.memory.enabled).toBe(false);
  expect(archived.memory.archives).toHaveLength(1);
});
it("本地跨档案拒绝访问，永久删除同步清除原文", async () => {
  const archived = await checkChatMemory("s");
  state.profile = "other";
  await expect(readChatMemory("s")).rejects.toThrow("档案");
  state.profile = "p";
  const result = await mutateChatMemory("s", { kind: "delete", revision: 1, archiveId: archived.memory.archives[0].id });
  expect(result.messages).toHaveLength(4);
  expect(result.memory.archives).toEqual([]);
});
it("短期密集长对话提前归档，空会话不产生空档案", async () => {
  sql.prepare("UPDATE chat_sessions SET created_at=?").run(Date.now());
  sql.prepare("UPDATE chat_messages SET content=? WHERE role='user'").run("长对话".repeat(1500));
  expect((await checkChatMemory("s")).memory.archives).toHaveLength(1);
  sql.prepare("INSERT INTO chat_sessions(id,profile_id,title,created_at) VALUES ('empty','p','空会话',1)").run();
  expect((await checkChatMemory("empty")).memory.archives).toEqual([]);
});
