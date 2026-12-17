import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 评论采集器(读回已发布笔记的评论 → note_comments)。
 *
 * 这里**不**测浏览器:playwright / 适配器 / 仓库全部 mock 掉,只锁编排逻辑 ——
 * 「找不到记录要拦住」「没绑账号要拦住」「每条评论都过一遍判重写入」「空页不能
 * 断言成『这条笔记没评论』」。真去开浏览器的是 healthCheck 那条链路已验证过的
 * 同一套骨架。
 */

const listPublishOverview = vi.fn();
const listMediaAccounts = vi.fn();
const upsertCommentFromPlatform = vi.fn();
const ensureChromiumProfileDir = vi.fn();
const readComments = vi.fn();
/** close() 必须是 async —— 返回 undefined 的话 .catch 会在 undefined 上炸 */
const close = vi.fn(async () => {});

vi.mock("../../repo", () => ({
  listPublishOverview: (...a: unknown[]) => listPublishOverview(...a),
  listMediaAccounts: (...a: unknown[]) => listMediaAccounts(...a),
  upsertCommentFromPlatform: (...a: unknown[]) => upsertCommentFromPlatform(...a),
}));

vi.mock("../../accounts/credentials", () => ({
  ensureChromiumProfileDir: (...a: unknown[]) => ensureChromiumProfileDir(...a),
}));

vi.mock("../../platforms/registry", () => ({
  getAdapter: () => ({ readComments: (...a: unknown[]) => readComments(...a) }),
}));

vi.mock("../../platforms/adapter-runtime", () => ({
  makeDesktopContext: (_c: unknown, dir: string) => ({ context: {}, userDataDir: dir }),
}));

vi.mock("playwright-core", () => ({
  chromium: {
    launchPersistentContext: vi.fn(async () => ({ close })),
  },
}));

import { collectCommentsForRecord } from "./commentCollect";

const RECORD_ID = "rec_1";

function fakeOverview() {
  return [
    {
      record: {
        id: RECORD_ID,
        channel: "xiaohongshu",
        url: "https://www.xiaohongshu.com/explore/aaaaaaaaaaaaaaaaaaaaaaaa",
        publishedAt: Date.now(),
      },
      task: null,
      latestMetric: null,
    },
  ];
}

function fakeAccount() {
  return [{ id: "acc_1", channel: "xiaohongshu", autoDisabled: false, profileId: "p-1" }];
}

function comment(id: string, body: string) {
  return { id, authorName: "路人", bodyText: body, createdAt: 1_700_000_000_000, likesCount: 2 };
}

describe("collectCommentsForRecord", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listPublishOverview.mockResolvedValue(fakeOverview());
    listMediaAccounts.mockResolvedValue(fakeAccount());
    ensureChromiumProfileDir.mockReturnValue("/tmp/profile-acc_1");
    readComments.mockResolvedValue({
      ok: true,
      value: { items: [comment("p1", "第一条"), comment("p2", "第二条")], hasMore: false, truncated: false },
    });
    upsertCommentFromPlatform.mockResolvedValue({ action: "inserted", comment: {} });
  });

  it("找不到发布记录 → 直接拦住,不开浏览器", async () => {
    listPublishOverview.mockResolvedValue([]);
    const r = await collectCommentsForRecord(RECORD_ID);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("找不到这条发布记录");
    expect(readComments).not.toHaveBeenCalled();
  });

  it("该渠道没有绑定账号 → 拦住并指向媒体账号中心(起不了浏览器)", async () => {
    listMediaAccounts.mockResolvedValue([]);
    const r = await collectCommentsForRecord(RECORD_ID);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("媒体账号中心");
    expect(readComments).not.toHaveBeenCalled();
  });

  it("账号被自动停用 → 拦住", async () => {
    listMediaAccounts.mockResolvedValue([{ ...fakeAccount()[0], autoDisabled: true }]);
    const r = await collectCommentsForRecord(RECORD_ID);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("自动停用");
  });

  it("成功:每条评论都过判重写入,并汇总新增 / 更新", async () => {
    upsertCommentFromPlatform
      .mockResolvedValueOnce({ action: "inserted", comment: {} })
      .mockResolvedValueOnce({ action: "updated", comment: {} });

    const r = await collectCommentsForRecord(RECORD_ID);

    expect(r).toMatchObject({ ok: true, inserted: 1, updated: 1, fetched: 2, truncated: false });
    expect(upsertCommentFromPlatform).toHaveBeenCalledTimes(2);
    // 平台评论 id 必须原样传下去 —— 它是判重键,丢了就会重复插入
    expect(upsertCommentFromPlatform).toHaveBeenCalledWith(
      expect.objectContaining({ recordId: RECORD_ID, platformCommentId: "p1", content: "第一条" }),
    );
    expect(close, "无论成败都要关浏览器,否则 profile 目录一直被占着").toHaveBeenCalled();
  });

  it("likesCount 缺失补 0(addComment 的 likes 是必填)", async () => {
    readComments.mockResolvedValue({
      ok: true,
      value: {
        items: [{ id: "p1", authorName: "路人", bodyText: "没有点赞数", createdAt: 1 }],
        hasMore: false,
        truncated: false,
      },
    });
    await collectCommentsForRecord(RECORD_ID);
    expect(upsertCommentFromPlatform).toHaveBeenCalledWith(expect.objectContaining({ likes: 0 }));
  });

  it("读到 0 条 → ok:true 但给 emptyHint,不断言「这条笔记没有评论」", async () => {
    readComments.mockResolvedValue({
      ok: true,
      value: { items: [], hasMore: false, truncated: false },
    });
    const r = await collectCommentsForRecord(RECORD_ID);
    expect(r.ok).toBe(true);
    expect(r.fetched).toBe(0);
    // 适配器点不开评论面板时也返空数组,所以措辞必须留有余地
    expect(r.emptyHint).toContain("也可能页面结构变了");
  });

  it("适配器报错(如非小红书渠道「即将开放」)→ 透传错误", async () => {
    readComments.mockResolvedValue({ ok: false, error: "知乎平台适配器即将开放" });
    const r = await collectCommentsForRecord(RECORD_ID);
    expect(r.ok).toBe(false);
    expect(r.error).toBe("知乎平台适配器即将开放");
  });

  it("被截断时如实上报(不是错误)", async () => {
    readComments.mockResolvedValue({
      ok: true,
      value: { items: [comment("p1", "x")], hasMore: true, truncated: true },
    });
    const r = await collectCommentsForRecord(RECORD_ID);
    expect(r.truncated).toBe(true);
    expect(r.ok).toBe(true);
  });

  it("单条写入失败 → ok:false 且仍关浏览器(不能把 profile 占着)", async () => {
    upsertCommentFromPlatform.mockRejectedValue(new Error("该发布记录不属于当前档案,拒绝写入评论"));
    const r = await collectCommentsForRecord(RECORD_ID);
    expect(r.ok).toBe(false);
    expect(r.error).toContain("不属于当前档案");
    expect(close).toHaveBeenCalled();
  });
});
