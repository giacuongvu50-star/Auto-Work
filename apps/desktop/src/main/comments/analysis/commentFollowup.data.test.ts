import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "@gravity/core/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock ./storage 在 localRepo 之前被求值(vi.mock hoist)
vi.mock("../../storage", () => ({
  getDb: vi.fn(),
  getSetting: vi.fn(),
  setSetting: vi.fn(),
  deleteSetting: vi.fn(),
  initStorage: vi.fn(),
}));

// Mock electron:deleteProfile 用 app.getPath("userData")
vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => "/tmp/gravity-test-userdata") },
}));

import * as storage from "../../storage";
import { MIGRATIONS } from "../../migrations";
import * as repo from "../../localRepo";

// ---- 测试 fixture ----

let sqlite: Database.Database;
let db: ReturnType<typeof storage.getDb>;

function freshDb() {
  sqlite = new Database(":memory:");
  sqlite.pragma("journal_mode = WAL");
  // 直接走 MIGRATIONS 跑迁移(锁住真实 schema,而不是手抄副本)
  const current = sqlite.pragma("user_version", { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    const m = MIGRATIONS[v];
    if (typeof m === "string") sqlite.exec(m);
    else m(sqlite);
  }
  sqlite.pragma(`user_version = ${MIGRATIONS.length}`);
  db = drizzle(sqlite, { schema });
}

function seedBaseData(): { profileId: string; recordId: string; commentId: string } {
  const profileId = "p-1";
  const recordId = "r-1";
  const commentId = "c-1";
  const now = Date.now();
  db.insert(schema.profiles).values({
    id: profileId,
    kind: "product",
    data: {},
    createdAt: now,
    updatedAt: now,
  }).run();
  // desktop 端 publish_records 列名:url / publishedAt(server 端是 noteUrl / publishedAt)
  db.insert(schema.publishRecords).values({
    id: recordId,
    taskId: "t-1",
    profileId,
    channel: "xiaohongshu",
    url: "https://example.com/n/1",
    publishedAt: now,
  }).run();
  db.insert(schema.noteComments).values({
    id: commentId,
    recordId,
    authorId: "u-1",
    authorName: "路人甲",
    content: "好文",
    publishedAt: now,
    source: "auto",
    isHighIntent: false,
    createdAt: now,
  }).run();
  return { profileId, recordId, commentId };
}

/**
 * §3 内容审核 J 段(PR #231)—— comment_followups 数据层单测。
 *
 * 与 commentFollowup.test.ts(PR-C 调度器,全 vi.mock)互补:
 * 本批不 mock,直接跑 better-sqlite3 + 真 drizzle,锁住 4 个数据层函数
 * 的关键不变量:
 * 1. addCommentFollowup 同 commentId + 同 draftedAtDate(同日)去重
 * 2. addCommentFollowup 不同日期(跨日)允许重复
 * 3. listPendingCommentFollowups 只返 applied_at IS NULL
 * 4. applyCommentFollowup 写回 note_comments.ai_reply + 标记 applied_at;
 *    二次调用返 inserted=false
 *
 * PR-F 评审 #185 决定:PR-C 不写 ai_reply,留 null;PR-F 接入时走
 * applyCommentFollowup —— 二次应用去重让 UI 知道"已应用,别再点"。
 */

describe("commentFollowups 数据层(评审 §3 段 PR-F)", () => {
  beforeEach(() => {
    freshDb();
    // vi.mock 的 getDb 返 freshDb 的 db
    vi.mocked(storage.getDb).mockReturnValue(db as unknown as ReturnType<typeof storage.getDb>);
  });

  afterEach(() => {
    sqlite.close();
    vi.clearAllMocks();
  });

  describe("addCommentFollowup", () => {
    it("首次插入 → inserted=true + 返 id", () => {
      const { profileId, recordId, commentId } = seedBaseData();
      const now = Date.now();
      const todayStart = new Date(now).setHours(0, 0, 0, 0);
      const r = repo.addCommentFollowup({
        profileId,
        recordId,
        commentId,
        channel: "xiaohongshu",
        draft: "感谢分享!",
        disclaimer: "AI 草稿,发布前请人工复核",
        draftedAt: now,
        draftedAtDate: todayStart,
      });
      expect(r.inserted).toBe(true);
      expect(r.id).toMatch(/^fup_/);
    });

    it("同日同 commentId 重复插入 → inserted=false(uniq index 去重)", () => {
      const { profileId, recordId, commentId } = seedBaseData();
      const now = Date.now();
      const todayStart = new Date(now).setHours(0, 0, 0, 0);
      // 第一次
      repo.addCommentFollowup({
        profileId, recordId, commentId, channel: "xiaohongshu",
        draft: "草稿 1", disclaimer: "d",
        draftedAt: now, draftedAtDate: todayStart,
      });
      // 第二次同日同 comment(模拟调度器重跑)
      const r2 = repo.addCommentFollowup({
        profileId, recordId, commentId, channel: "xiaohongshu",
        draft: "草稿 2(同日重草)", disclaimer: "d",
        draftedAt: now + 1000, draftedAtDate: todayStart,
      });
      expect(r2.inserted).toBe(false);
      // 草稿 1 仍保留(uniq 命中,没有 UPDATE)
      const rows = repo.listCommentFollowups(commentId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.draft).toBe("草稿 1");
    });

    it("跨日同 commentId 允许重复(不同 draftedAtDate)", () => {
      const { profileId, recordId, commentId } = seedBaseData();
      const today = new Date("2026-09-02T14:00:00").getTime();
      const tomorrow = new Date("2026-09-03T14:00:00").getTime();
      const todayStart = new Date(today).setHours(0, 0, 0, 0);
      const tomorrowStart = new Date(tomorrow).setHours(0, 0, 0, 0);
      const r1 = repo.addCommentFollowup({
        profileId, recordId, commentId, channel: "xiaohongshu",
        draft: "Day 1", disclaimer: "d",
        draftedAt: today, draftedAtDate: todayStart,
      });
      const r2 = repo.addCommentFollowup({
        profileId, recordId, commentId, channel: "xiaohongshu",
        draft: "Day 2", disclaimer: "d",
        draftedAt: tomorrow, draftedAtDate: tomorrowStart,
      });
      expect(r1.inserted).toBe(true);
      expect(r2.inserted).toBe(true);
      const rows = repo.listCommentFollowups(commentId);
      expect(rows).toHaveLength(2);
    });
  });

  describe("listPendingCommentFollowups", () => {
    it("只返 applied_at IS NULL 的草稿", () => {
      const { profileId, recordId, commentId } = seedBaseData();
      const now = Date.now();
      const todayStart = new Date(now).setHours(0, 0, 0, 0);
      const a = repo.addCommentFollowup({
        profileId, recordId, commentId, channel: "xiaohongshu",
        draft: "pending", disclaimer: "d",
        draftedAt: now, draftedAtDate: todayStart,
      });
      const b = repo.addCommentFollowup({
        profileId, recordId, commentId: "c-2", channel: "xiaohongshu",
        draft: "to be applied", disclaimer: "d",
        draftedAt: now + 1, draftedAtDate: todayStart,
      });
      expect(a.id).toBeTruthy();
      const aId = a.id;
      // 立即应用 b(applied_at 填上)
      const bId = b.id;
      expect(bId).toBeTruthy();
      // 先建一个 ai_reply 字段(PR-F applyCommentFollowup 写回)
      db.update(schema.noteComments)
        .set({ aiReply: "to be applied" })
        .where(eq(schema.noteComments.id, "c-2"))
        .run();
      repo.applyCommentFollowup(bId);

      const pending = repo.listPendingCommentFollowups();
      // 只有 a 还 pending,b 已 applied
      const pendingIds = pending.map((p) => p.id);
      expect(pendingIds).toContain(aId);
      expect(pendingIds).not.toContain(bId);
      expect(pending).toHaveLength(1);
    });
  });

  describe("applyCommentFollowup", () => {
    it("应用一条草稿 → 写回 note_comments.ai_reply + 标记 applied_at", () => {
      const { profileId, recordId, commentId } = seedBaseData();
      const now = Date.now();
      const todayStart = new Date(now).setHours(0, 0, 0, 0);
      const r = repo.addCommentFollowup({
        profileId, recordId, commentId, channel: "xiaohongshu",
        draft: "感谢分享!", disclaimer: "AI 草稿,发布前请人工复核",
        draftedAt: now, draftedAtDate: todayStart,
      });
      const id = r.id;

      const result = repo.applyCommentFollowup(id);
      expect(result.inserted).toBe(true);
      expect(result.followup?.appliedAt).not.toBeNull();

      // ai_reply 写回
      const note = db.select().from(schema.noteComments).where(eq(schema.noteComments.id, commentId)).get();
      expect(note?.aiReply).toBe("感谢分享!");
    });

    it("二次应用同一条 followup → inserted=false(已应用过)", () => {
      const { profileId, recordId, commentId } = seedBaseData();
      const now = Date.now();
      const todayStart = new Date(now).setHours(0, 0, 0, 0);
      const r = repo.addCommentFollowup({
        profileId, recordId, commentId, channel: "xiaohongshu",
        draft: "草稿", disclaimer: "d",
        draftedAt: now, draftedAtDate: todayStart,
      });
      const id = r.id;
      // 第一次应用
      const r1 = repo.applyCommentFollowup(id);
      expect(r1.inserted).toBe(true);
      // 第二次应用(模拟用户重复点)
      const r2 = repo.applyCommentFollowup(id);
      expect(r2.inserted).toBe(false);
      // 返的 followup 数据(让 UI 知道已应用)
      expect(r2.followup?.appliedAt).not.toBeNull();
    });

    it("不存在的 followupId → inserted=false + followup:null", () => {
      const r = repo.applyCommentFollowup("fup-not-exist");
      expect(r.inserted).toBe(false);
      expect(r.followup).toBeNull();
    });
  });
});
