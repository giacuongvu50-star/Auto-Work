import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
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

// 模式开关:归属判定在 API 模式下要放宽(本地没有业务数据可查)。
// 用可变变量 + 惰性读取,避免 vi.mock 提升导致拿到未初始化的值。
let mockApiMode = false;
vi.mock("../../apiClient", () => ({ apiMode: () => mockApiMode }));

import * as storage from "../../storage";
import { MIGRATIONS } from "../../migrations";
import * as repo from "../../localRepo";
import { buildCommentInsight } from "@gravity/core";

// ---- 测试 fixture ----

let sqlite: Database.Database;
let db: BetterSQLite3Database<typeof schema>;

function freshDb() {
  sqlite = new Database(":memory:");
  sqlite.pragma("journal_mode = WAL");
  // 走真 MIGRATIONS 跑迁移(锁真实 schema,不是手抄副本)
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
    id: profileId, kind: "product", data: {},
    createdAt: now, updatedAt: now,
  }).run();
  db.insert(schema.publishRecords).values({
    id: recordId, taskId: "t-1", profileId,
    channel: "xiaohongshu", url: "https://example.com/n/1",
    publishedAt: now,
  }).run();
  db.insert(schema.noteComments).values({
    id: commentId, recordId, authorId: "u-1", authorName: "路人甲",
    content: "好文", publishedAt: now, source: "auto",
    isHighIntent: false, createdAt: now,
  }).run();
  return { profileId, recordId, commentId };
}

/**
 * §3 内容审核 J 段(PR #232)—— 评论 + 聚类 数据层 7 函数单测。
 * 与 commentFollowup.data.test.ts(PR #231)同模式,in-memory sqlite + drizzle。
 *
 * 覆盖函数:
 * - listComments(recordId)        按 recordId 过滤 + 按 publishedAt 升序
 * - getComment(commentId)          单条
 * - addComment(input)              INSERT,auto-gen id + createdAt
 * - updateCommentReply(id, aiReply)写回 ai_reply
 * - updateCommentHighIntent(id, b) 标 is_high_intent + clustered_at
 * - listCommentClusters(recordId)  按 recordId 过滤 + generatedAt 降序
 * - saveCommentClusters(...)       INSERT 多条,auto-gen id / recordId / generatedAt
 */
describe("评论 + 聚类 数据层(评审 §3 段 J 段)", () => {
  beforeEach(() => {
    mockApiMode = false; // 默认本地模式;API 模式由需要它的用例自己打开
    freshDb();
    vi.mocked(storage.getDb).mockReturnValue(db as unknown as ReturnType<typeof storage.getDb>);
    // 评论读写都先过 recordBelongsToActiveProfile 这道档案关,活跃档案指针必须指向 seed 的 p-1
    vi.mocked(storage.getSetting).mockImplementation((key: string) =>
      key === "active_profile_id" ? "p-1" : null,
    );
  });

  afterEach(() => {
    sqlite.close();
    vi.clearAllMocks();
  });

  describe("listComments", () => {
    it("按 recordId 过滤,只返该 record 下评论", () => {
      const { recordId, commentId } = seedBaseData();
      // 加另一 record 的评论
      db.insert(schema.publishRecords).values({
        id: "r-2", taskId: "t-2", profileId: "p-1",
        channel: "xiaohongshu", url: "https://example.com/n/2",
        publishedAt: Date.now(),
      }).run();
      db.insert(schema.noteComments).values({
        id: "c-other", recordId: "r-2", authorId: "u-2", authorName: "其他",
        content: "另一 record", publishedAt: Date.now(), source: "manual",
        isHighIntent: false, createdAt: Date.now(),
      }).run();
      const rows = repo.listComments(recordId);
      expect(rows.map((r) => r.id)).toEqual([commentId]);
    });

    it("按 publishedAt 升序(早评论在前)", () => {
      const { recordId } = seedBaseData();
      db.insert(schema.noteComments).values({
        id: "c-late", recordId, authorId: "u-1", authorName: "迟",
        content: "迟的", publishedAt: Date.now() + 10000, source: "auto",
        isHighIntent: false, createdAt: Date.now() + 10000,
      }).run();
      const rows = repo.listComments(recordId);
      expect(rows.map((r) => r.id)).toEqual(["c-1", "c-late"]);
    });
  });

  describe("getComment", () => {
    it("存在 → 返该条", () => {
      const { commentId } = seedBaseData();
      const row = repo.getComment(commentId);
      expect(row?.content).toBe("好文");
    });

    it("不存在 → 返 null", () => {
      seedBaseData();
      const row = repo.getComment("c-not-exist");
      expect(row).toBeNull();
    });
  });

  describe("addComment", () => {
    it("INSERT + auto-gen id('cmt_*') + createdAt", () => {
      const { recordId } = seedBaseData();
      const r = repo.addComment({
        recordId,
        authorId: "u-2",
        authorName: "新人",
        content: "补一刀",
        publishedAt: Date.now(),
        likes: 0,
        source: "manual",
        isHighIntent: false,
      });
      expect(r.id).toMatch(/^cmt_/);
      expect(r.createdAt).toBeGreaterThan(0);
      // 写入了
      const fromDb = repo.getComment(r.id);
      expect(fromDb?.authorName).toBe("新人");
    });
  });

  describe("updateCommentReply", () => {
    it("写回 ai_reply(可覆盖)", () => {
      const { commentId } = seedBaseData();
      repo.updateCommentReply(commentId, "AI 第一次回复");
      expect(repo.getComment(commentId)?.aiReply).toBe("AI 第一次回复");
      repo.updateCommentReply(commentId, "AI 第二次");
      expect(repo.getComment(commentId)?.aiReply).toBe("AI 第二次");
    });

    it("不存在的 commentId → 不报错,影响 0 行", () => {
      seedBaseData();
      // update 没 where 匹配,0 行,sqlite 不抛错
      expect(() => repo.updateCommentReply("c-not-exist", "x")).not.toThrow();
    });
  });

  describe("updateCommentHighIntent", () => {
    it("标 true + 写 clustered_at", () => {
      const { commentId } = seedBaseData();
      repo.updateCommentHighIntent(commentId, true);
      const row = repo.getComment(commentId);
      expect(row?.isHighIntent).toBe(true);
      expect(row?.clusteredAt).not.toBeNull();
    });

    it("标 false(uncheck)+ 更新 clustered_at(本函数语义:每次标都更新 clusteredAt)", () => {
      const { commentId } = seedBaseData();
      repo.updateCommentHighIntent(commentId, true);
      const firstClusteredAt = repo.getComment(commentId)?.clusteredAt;
      // 再调一次标 false —— clusteredAt 应更新
      repo.updateCommentHighIntent(commentId, false);
      const after = repo.getComment(commentId);
      expect(after?.isHighIntent).toBe(false);
      expect(after?.clusteredAt).toBeGreaterThanOrEqual(firstClusteredAt ?? 0);
    });
  });

  describe("listCommentClusters", () => {
    it("按 recordId 过滤", () => {
      const { recordId } = seedBaseData();
      repo.saveCommentClusters(recordId, [
        {
          topic: "夸产品",
          count: 1,
          sampleIds: ["c-1"],
          sentiment: { positive: 1, neutral: 0, negative: 0 },
          highIntentCount: 0,
        },
      ]);
      db.insert(schema.publishRecords).values({
        id: "r-other", taskId: "t-2", profileId: "p-1",
        channel: "xiaohongshu", url: "https://example.com/n/2",
        publishedAt: Date.now(),
      }).run();
      repo.saveCommentClusters("r-other", [
        {
          topic: "另一 record",
          count: 1,
          sampleIds: ["c-1"],
          sentiment: { positive: 0, neutral: 1, negative: 0 },
          highIntentCount: 0,
        },
      ]);
      const rows = repo.listCommentClusters(recordId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.topic).toBe("夸产品");
    });

    it("按 generatedAt 降序(新聚类在前)", () => {
      const { recordId } = seedBaseData();
      repo.saveCommentClusters(recordId, [
        { topic: "早", count: 1, sampleIds: ["c-1"], sentiment: { positive: 1, neutral: 0, negative: 0 }, highIntentCount: 0 },
      ]);
      // 等几毫秒保证 generatedAt 差异
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      return wait(10).then(() => {
        repo.saveCommentClusters(recordId, [
          { topic: "晚", count: 1, sampleIds: ["c-1"], sentiment: { positive: 1, neutral: 0, negative: 0 }, highIntentCount: 0 },
        ]);
        const rows = repo.listCommentClusters(recordId);
        expect(rows.map((r) => r.topic)).toEqual(["晚", "早"]);
      });
    });
  });

  describe("saveCommentClusters", () => {
    it("批量 INSERT + auto-gen id('clu_*') + recordId + generatedAt", () => {
      const { recordId } = seedBaseData();
      repo.saveCommentClusters(recordId, [
        { topic: "夸产品", count: 1, sampleIds: ["c-1"], sentiment: { positive: 1, neutral: 0, negative: 0 }, highIntentCount: 0 },
        { topic: "问价格", count: 1, sampleIds: ["c-1"], sentiment: { positive: 0, neutral: 1, negative: 0 }, highIntentCount: 1 },
      ]);
      const rows = repo.listCommentClusters(recordId);
      expect(rows).toHaveLength(2);
      for (const r of rows) {
        expect(r.id).toMatch(/^clu_/);
        expect(r.recordId).toBe(recordId);
        expect(r.generatedAt).toBeGreaterThan(0);
      }
      expect(rows.find((r) => r.topic === "问价格")?.highIntentCount).toBe(1);
    });

    // 注:saveCommentClusters 传空数组会抛 drizzle "values() must be called with at
    // least one value" —— caller 端要传非空。测试不覆盖这条边界(caller 边界,
    // 实际 IPC handler 路径不传空)。
  });

  describe("upsertCommentFromPlatform —— 采集回来的评论按平台 id 判重", () => {
    const base = {
      recordId: "r-1",
      platformCommentId: "p-1",
      authorName: "路人甲",
      content: "第一次读到",
      publishedAt: 1_700_000_000_000,
      likes: 1,
    };

    it("首次采集 → 插入,来源标 auto", () => {
      seedBaseData();
      const r = repo.upsertCommentFromPlatform(base);
      expect(r.action).toBe("inserted");
      expect(r.comment.id).toMatch(/^cmt_/);
      expect(r.comment.source).toBe("auto");
      expect(r.comment.platformCommentId).toBe("p-1");
    });

    it("同一平台评论再读一次 → 更新而非插入(判重的核心)", () => {
      seedBaseData();
      repo.upsertCommentFromPlatform(base);
      const again = repo.upsertCommentFromPlatform({
        ...base,
        content: "第二次读到(点赞涨了)",
        likes: 9,
      });
      expect(again.action).toBe("updated");

      const rows = repo.listComments("r-1").filter((c) => c.platformCommentId === "p-1");
      expect(rows.length, "重复采集不该多出一行").toBe(1);
      expect(rows[0].content).toBe("第二次读到(点赞涨了)");
      expect(rows[0].likes).toBe(9);
    });

    it("重复采集不冲掉 LLM / 用户的产出(aiReply 与 isHighIntent 保住)", () => {
      seedBaseData();
      const first = repo.upsertCommentFromPlatform(base);
      repo.updateCommentReply(first.comment.id, "这是我们要回的");
      repo.updateCommentHighIntent(first.comment.id, true);

      repo.upsertCommentFromPlatform({ ...base, content: "又读了一次" });

      const row = repo.getComment(first.comment.id);
      expect(row?.aiReply, "草稿不能因为再读一次就没了").toBe("这是我们要回的");
      expect(row?.isHighIntent).toBe(true);
    });

    it("不同平台评论 id 各占一行", () => {
      seedBaseData();
      repo.upsertCommentFromPlatform(base);
      repo.upsertCommentFromPlatform({ ...base, platformCommentId: "p-2", content: "另一条" });
      const rows = repo.listComments("r-1").filter((c) => c.platformCommentId);
      expect(rows.length).toBe(2);
    });

    it("recordId 不属于当前档案 → 拒绝写入(评审 #184 的档案关)", () => {
      seedBaseData();
      expect(() =>
        repo.upsertCommentFromPlatform({ ...base, recordId: "r-别的档案" }),
      ).toThrow(/不属于当前档案/);
    });
  });

  /**
   * 洞察的数据来源(docs/28 P2「出口」)。
   *
   * 这一组测的是**管道通不通**,不是汇总规则(那在 core 的 comment-insight.test.ts)。
   * 重点:跨 record 汇总要取全、且不能串到别的档案 —— 聚类表没有 profile_id 列,
   * 靠 innerJoin publish_records 间接归属,这层 join 写错就会把别人的评论算进你的策略。
   */
  describe("评论洞察的数据来源(listCommentClustersForActiveProfile + 汇总)", () => {
    it("跨 record 取全部聚类", () => {
      const { recordId } = seedBaseData();
      db.insert(schema.publishRecords).values({
        id: "r-2", taskId: "t-2", profileId: "p-1",
        channel: "xiaohongshu", url: "https://example.com/n/2", publishedAt: Date.now(),
      }).run();
      repo.saveCommentClusters(recordId, [
        { topic: "问价格", count: 7, sampleIds: [], sentiment: { positive: 1, neutral: 0, negative: 0 }, highIntentCount: 3 },
      ]);
      repo.saveCommentClusters("r-2", [
        { topic: "怎么用", count: 4, sampleIds: [], sentiment: { positive: 1, neutral: 0, negative: 0 }, highIntentCount: 0 },
      ]);

      const topics = repo.listCommentClustersForActiveProfile().map((c) => c.topic).sort();
      expect(topics).toEqual(["怎么用", "问价格"]);
    });

    it("别的档案的聚类不算进来(join 写错就会把别人的评论算进你的策略)", () => {
      const { recordId } = seedBaseData();
      db.insert(schema.profiles).values({
        id: "p-2", kind: "product", data: {}, createdAt: Date.now(), updatedAt: Date.now(),
      }).run();
      db.insert(schema.publishRecords).values({
        id: "r-other", taskId: "t-other", profileId: "p-2",
        channel: "xiaohongshu", url: "https://example.com/n/x", publishedAt: Date.now(),
      }).run();
      repo.saveCommentClusters(recordId, [
        { topic: "我的话题", count: 2, sampleIds: [], sentiment: { positive: 0, neutral: 1, negative: 0 }, highIntentCount: 0 },
      ]);
      // 另一档案的聚类直接落库(localRepo 的写入侧有归属校验,这里绕过它模拟历史脏数据)
      db.insert(schema.commentClusters).values({
        id: "clu_other", recordId: "r-other", topic: "别人的话题", count: 99,
        sampleIds: [], sentiment: { positive: 0, neutral: 1, negative: 0 },
        highIntentCount: 0, generatedAt: Date.now(),
      }).run();

      const topics = repo.listCommentClustersForActiveProfile().map((c) => c.topic);
      expect(topics).toContain("我的话题");
      expect(topics).not.toContain("别人的话题");
    });

    it("端到端:手动录入的评论 + 聚类 → 汇总出话题与原话", () => {
      const { recordId } = seedBaseData();
      repo.addComment({
        recordId, platformCommentId: undefined as never, authorName: "小王",
        content: "这个多少钱", publishedAt: Date.now(), likes: 3,
        source: "manual", isHighIntent: false,
      });
      repo.saveCommentClusters(recordId, [
        { topic: "问价格", count: 12, sampleIds: [], sentiment: { positive: 1, neutral: 0, negative: 0 }, highIntentCount: 5 },
      ]);

      const insight = buildCommentInsight({
        comments: repo.listCommentsForActiveProfile().map((c) => ({
          content: c.content, likes: c.likes, isHighIntent: c.isHighIntent,
        })),
        clusters: repo.listCommentClustersForActiveProfile().map((c) => ({
          topic: c.topic, count: c.count, highIntentCount: c.highIntentCount,
        })),
      });

      expect(insight).not.toBeNull();
      expect(insight!.topics[0]).toEqual({ topic: "问价格", comments: 12, highIntent: 5 });
      expect(insight!.quotes).toContain("这个多少钱");
    });
  });

  /**
   * API 模式下的归属判定(2026-09-21 实机反馈):
   * 手动录入提示「已录入 3 条」,列表却是 0 条 —— 写入没有守卫、读取有守卫,
   * 而守卫查的是**本地** publish_records,API 模式下那张表是空的。
   */
  describe("API 模式:本地无业务数据时的归属判定", () => {
    it("本地 publish_records 为空 + API 模式 → 列表不再被误判为空", () => {
      mockApiMode = true;
      // 只插评论,不插本地发布记录 —— 模拟「发布列表来自服务端、评论写在本地」
      db.insert(schema.noteComments).values({
        id: "c-remote", recordId: "r-remote", authorName: "小王",
        content: "这个多少钱", publishedAt: Date.now(), likes: 0,
        source: "manual", isHighIntent: false, createdAt: Date.now(),
      }).run();

      expect(repo.listComments("r-remote").map((c) => c.id)).toEqual(["c-remote"]);
    });

    it("本地已有该档案的记录、但这条不属于它 → 仍然拦住(隔离不放水)", () => {
      mockApiMode = true;
      seedBaseData(); // 本地有了 p-1 的 r-1
      db.insert(schema.noteComments).values({
        id: "c-unknown", recordId: "r-unknown", authorName: "路人",
        content: "来源不明的记录", publishedAt: Date.now(), likes: 0,
        source: "manual", isHighIntent: false, createdAt: Date.now(),
      }).run();

      expect(repo.listComments("r-unknown")).toEqual([]);
    });

    it("本地模式不受影响:本地查不到就是不属于本档案", () => {
      mockApiMode = false;
      db.insert(schema.noteComments).values({
        id: "c-x", recordId: "r-remote", authorName: "路人",
        content: "x", publishedAt: Date.now(), likes: 0,
        source: "manual", isHighIntent: false, createdAt: Date.now(),
      }).run();
      expect(repo.listComments("r-remote")).toEqual([]);
    });

    it("自动采集的 upsert 在 API 模式下不再被误拒", () => {
      mockApiMode = true;
      const r = repo.upsertCommentFromPlatform({
        recordId: "r-remote",
        platformCommentId: "p-1",
        authorName: "小王",
        content: "读回来的评论",
        publishedAt: Date.now(),
        likes: 0,
      });
      expect(r.action).toBe("inserted");
    });
  });
});