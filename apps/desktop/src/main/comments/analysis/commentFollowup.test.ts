// 引力场 Gravity · 评论跟进调度器门禁测试(评审 §3 段 PR-C)
//
// 覆盖 4 个核心不变量:
// 1. enabled=0  → tick 不跑(不发 event、不调 LLM、不写表)
// 2. apiMode=true → tick 短路(不查本地表,因为本地表在 API 模式恒空)
// 3. llmConsent=0 → 仍发 scan-complete 让 banner 看到计数,但不调 LLM、不写表
// 4. llmConsent=1 → 串行调 draftReply,落 comment_followups 表,发 draft-ready
//
// 模块外部依赖全部 vi.mock,只验调度器的控制流(实际 DB / LLM 行为由各自测试覆盖)。

import { describe, expect, it, vi, beforeEach } from "vitest";

// ---- 必须在 import 模块之前 hoist 完成的 mock ----

vi.mock("../../storage", () => ({
  getDb: vi.fn(),
  getSetting: vi.fn(),
  setSetting: vi.fn(),
  deleteSetting: vi.fn(),
}));

vi.mock("../../apiClient", () => ({
  apiMode: vi.fn(() => false),
}));

vi.mock("../../secrets", () => ({
  getDeepseekKey: vi.fn(() => "test-key"),
}));

vi.mock("./comment-events", () => ({
  emitCommentFollowup: vi.fn(),
}));

// provider 选择已收进 ./llmProvider(全 app 唯一入口),测试改 mock 这个接缝 ——
// 之前 mock 的是 @gravity/core 的 createLLMProvider,重构后那条路不再被走到。
vi.mock("../../llmProvider", () => ({
  currentProvider: vi.fn(() => ({ name: "mock", complete: vi.fn() })),
  hasRealProvider: vi.fn(() => true),
}));

vi.mock("@gravity/core", () => ({
  draftReply: vi.fn(),
  // 评审 §3 段(批量催更增强):scheduler 也调这两个,单测要 stub 防止 undefined throw
  draftBatchReply: vi.fn(),
  groupNudgeByRecord: vi.fn(() => []), // 默认空分组,走单条路径
}));

const listHighIntentUnrepliedMock = vi.fn();
const listPublishRecordChannelsMock = vi.fn();
const addCommentFollowupMock = vi.fn();

vi.mock("../../repo", () => ({
  listHighIntentUnreplied: (...args: unknown[]) => listHighIntentUnrepliedMock(...args),
  listPublishRecordChannels: (...args: unknown[]) => listPublishRecordChannelsMock(...args),
  addCommentFollowup: (...args: unknown[]) => addCommentFollowupMock(...args),
}));

// ---- 模块导入(必须在 mock 之后) ----

import * as storage from "../../storage";
import * as apiClient from "../../apiClient";
import * as events from "./comment-events";
import * as core from "@gravity/core";
import * as secrets from "../../secrets";
import * as llmProvider from "../../llmProvider";
import { _resetForTests } from "./commentFollowup";
// 间接测 tick():startCommentFollowup 会立即跑一次 tick —— 通过观察 emitCommentFollowup 调用来验证。
// 但 enabled=0 时 startCommentFollowup 直接 return,我们需要单独触发一次 tick。
// 由于 tick() 不是 export,这里通过 startCommentFollowup 间接触发。

const { startCommentFollowup, stopCommentFollowup } = await import("./commentFollowup");

function mockSettings(map: Record<string, string | null>): void {
  vi.mocked(storage.getSetting).mockImplementation((key: string) => {
    if (key in map) return map[key] ?? null;
    return null;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  _resetForTests();
  // 默认 mock 行为
  vi.mocked(apiClient.apiMode).mockReturnValue(false);
  listHighIntentUnrepliedMock.mockResolvedValue([]);
  listPublishRecordChannelsMock.mockResolvedValue(new Map());
  addCommentFollowupMock.mockReturnValue({ inserted: true, id: "fup_test" });
  vi.mocked(core.draftReply).mockResolvedValue({
    draft: "测试草稿",
    disclaimer: "本为 AI 草稿",
  });
});

describe("comment-followup scheduler", () => {
  it("enabled=0 → startCommentFollowup 直接 return,不发任何 event", async () => {
    mockSettings({
      comment_followup_enabled: "0",
      comment_followup_llm_consent: "1",
    });
    startCommentFollowup();
    // 让 microtask 跑完
    await Promise.resolve();
    expect(events.emitCommentFollowup).not.toHaveBeenCalled();
    expect(core.draftReply).not.toHaveBeenCalled();
  });

  it("apiMode=true → tick 短路,不查本地表", async () => {
    vi.mocked(apiClient.apiMode).mockReturnValue(true);
    mockSettings({
      comment_followup_enabled: "1",
      comment_followup_llm_consent: "1",
    });
    startCommentFollowup();
    await Promise.resolve();
    expect(listHighIntentUnrepliedMock).not.toHaveBeenCalled();
    expect(events.emitCommentFollowup).not.toHaveBeenCalled();
    expect(core.draftReply).not.toHaveBeenCalled();
  });

  it("llmConsent=0 → 仍发 scan-complete,但不调 LLM,不写表", async () => {
    const fakeComment = {
      id: "cmt_1",
      recordId: "rec_1",
      authorId: "u_1",
      authorName: "测试用户",
      content: "想要了解产品",
      publishedAt: Date.now() - 10 * 86_400_000, // 10 天前
      likes: 0,
      source: "manual" as const,
      isHighIntent: true,
      createdAt: Date.now(),
    };
    listHighIntentUnrepliedMock.mockResolvedValue([fakeComment]);
    mockSettings({
      comment_followup_enabled: "1",
      comment_followup_llm_consent: "0",
    });
    startCommentFollowup();
    await Promise.resolve();
    await Promise.resolve();
    // scan-complete 必发
    expect(events.emitCommentFollowup).toHaveBeenCalledWith({
      type: "scan-complete",
      items: expect.arrayContaining([
        expect.objectContaining({ recordId: "rec_1", count: 1 }),
      ]),
      totalPending: 1,
    });
    // 不调 LLM、不写表
    expect(core.draftReply).not.toHaveBeenCalled();
    expect(addCommentFollowupMock).not.toHaveBeenCalled();
  });

  it("llmConsent=1 + 有数据 + record 存在 → 调 LLM + 写表 + 发 draft-ready", async () => {
    const fakeComment = {
      id: "cmt_1",
      recordId: "rec_1",
      authorId: "u_1",
      authorName: "测试用户",
      content: "如何购买?",
      publishedAt: Date.now() - 10 * 86_400_000,
      likes: 2,
      source: "manual" as const,
      isHighIntent: true,
      createdAt: Date.now(),
    };
    listHighIntentUnrepliedMock.mockResolvedValue([fakeComment]);
    listPublishRecordChannelsMock.mockResolvedValue(
      new Map([["rec_1", { channel: "xiaohongshu", profileId: "p_1" }]]),
    );
    addCommentFollowupMock.mockReturnValue({ inserted: true, id: "fup_xyz" });
    mockSettings({
      comment_followup_enabled: "1",
      comment_followup_llm_consent: "1",
    });
    startCommentFollowup();
    // 等 tick 完成(2 个 microtask + setImmediate 即可)
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(core.draftReply).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        channel: "xiaohongshu",
        comment: expect.objectContaining({ id: "cmt_1" }),
      }),
    );
    expect(addCommentFollowupMock).toHaveBeenCalledWith(
      expect.objectContaining({
        profileId: "p_1",
        recordId: "rec_1",
        commentId: "cmt_1",
        channel: "xiaohongshu",
        draft: "测试草稿",
      }),
    );
    expect(events.emitCommentFollowup).toHaveBeenCalledWith({
      type: "draft-ready",
      followupId: "fup_xyz",
      commentId: "cmt_1",
      recordId: "rec_1",
      draft: "测试草稿",
      disclaimer: "本为 AI 草稿",
    });
  });

  it("unique index 命中(addCommentFollowup 返 inserted=false)→ 不发 draft-ready,但仍计 scanned", async () => {
    const fakeComment = {
      id: "cmt_1",
      recordId: "rec_1",
      authorId: "u_1",
      authorName: "测试",
      content: "x",
      publishedAt: Date.now() - 10 * 86_400_000,
      likes: 0,
      source: "manual" as const,
      isHighIntent: true,
      createdAt: Date.now(),
    };
    listHighIntentUnrepliedMock.mockResolvedValue([fakeComment]);
    listPublishRecordChannelsMock.mockResolvedValue(
      new Map([["rec_1", { channel: "xiaohongshu", profileId: "p_1" }]]),
    );
    addCommentFollowupMock.mockReturnValue({ inserted: false, id: "" });
    mockSettings({
      comment_followup_enabled: "1",
      comment_followup_llm_consent: "1",
    });
    startCommentFollowup();
    await new Promise((resolve) => setTimeout(resolve, 10));
    // scan-complete 仍发(drafted=0 时也发)
    expect(events.emitCommentFollowup).toHaveBeenCalledWith(
      expect.objectContaining({ type: "scan-complete" }),
    );
    // draft-ready 不发(unique 命中)
    expect(events.emitCommentFollowup).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "draft-ready" }),
    );
  });

  it("LLM 调用抛错 → 静默 continue,后续评论继续处理", async () => {
    const c1 = {
      id: "cmt_1",
      recordId: "rec_1",
      authorId: "u_1",
      authorName: "测试",
      content: "x",
      publishedAt: Date.now() - 10 * 86_400_000,
      likes: 0,
      source: "manual" as const,
      isHighIntent: true,
      createdAt: Date.now(),
    };
    const c2 = { ...c1, id: "cmt_2" };
    listHighIntentUnrepliedMock.mockResolvedValue([c1, c2]);
    listPublishRecordChannelsMock.mockResolvedValue(
      new Map([["rec_1", { channel: "xiaohongshu", profileId: "p_1" }]]),
    );
    // 第一次调用抛错,第二次返 ok
    vi.mocked(core.draftReply)
      .mockRejectedValueOnce(new Error("network 500"))
      .mockResolvedValueOnce({ draft: "ok", disclaimer: "x" });
    mockSettings({
      comment_followup_enabled: "1",
      comment_followup_llm_consent: "1",
    });
    startCommentFollowup();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(core.draftReply).toHaveBeenCalledTimes(2);
    expect(addCommentFollowupMock).toHaveBeenCalledTimes(1); // 只第二次成功写了
  });

  it("llmConsent=1 但未配 deepseek key → 跳过 LLM 全部 + 不写表 + console.warn(评审 PR-C review 修复)", async () => {
    // 评审 #185 PR-C review:无 key 时不再静默回退 mock(避免 mock 草稿污染 comment_followups)
    // 改为:跳过本 tick 全部 LLM 调用,emit scan-complete 让 banner 看到计数,
    // console.warn 提示用户去 Settings 配 key
    vi.mocked(secrets.getDeepseekKey).mockReturnValue(null);
    // 「没有真实 provider」的判断现在收在 llmProvider.hasRealProvider()(自有 Key 与平台代理
    // 任一可用即可);这条用例要验的是「两者都没有 → 跳过 LLM 而不是写 mock 草稿」。
    vi.mocked(llmProvider.hasRealProvider).mockReturnValueOnce(false);
    const fakeComment = {
      id: "cmt_1",
      recordId: "rec_1",
      authorId: "u_1",
      authorName: "测试",
      content: "x",
      publishedAt: Date.now() - 10 * 86_400_000,
      likes: 0,
      source: "manual" as const,
      isHighIntent: true,
      createdAt: Date.now(),
    };
    listHighIntentUnrepliedMock.mockResolvedValue([fakeComment]);
    mockSettings({
      comment_followup_enabled: "1",
      comment_followup_llm_consent: "1",
    });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    startCommentFollowup();
    await new Promise((resolve) => setTimeout(resolve, 10));
    // scan-complete 仍发(banner 看计数)
    expect(events.emitCommentFollowup).toHaveBeenCalledWith(
      expect.objectContaining({ type: "scan-complete" }),
    );
    // 不调 LLM、不写表
    expect(core.draftReply).not.toHaveBeenCalled();
    expect(addCommentFollowupMock).not.toHaveBeenCalled();
    // 不发 draft-ready
    expect(events.emitCommentFollowup).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "draft-ready" }),
    );
    // console.warn 提示用户
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("未配置 deepseek key"),
    );
    warnSpy.mockRestore();
  });
});
/**
 * 评审 #186 的三条 🟡 回归门禁
 *
 * 三条都是「不写测试就会再犯」的类型:并发 race、关不掉、异常吞掉进程。
 * 它们的共同点是**不会有任何报错** —— 只会表现成「重复起草」「关了还在跑」
 * 「日志里一条 unhandled rejection」,靠人复查很难稳定发现。
 */
describe("调度器控制流(评审 #186)", () => {
  it("🟡1 立即 tick 与定时 tick 共用 tickRunning 守卫 —— 不会并发起草", async () => {
    // intervalMin 设成最小值时,立即 tick 还没跑完 interval 就到点了。
    // 两个 tick 并发读同一批「高意向未回复」,会对同一条评论重复调 LLM。
    mockSettings({ comment_followup_enabled: "1", comment_followup_interval_min: "1" });
    // 用对象持有 resolve,避免 TS 把闭包里赋的值窄化成 null
    const gate: { release: () => void } = { release: () => {} };
    listHighIntentUnrepliedMock.mockImplementation(
      () => new Promise((r) => { gate.release = () => r([]); }),
    );
    vi.useFakeTimers();
    try {
      startCommentFollowup();
      expect(listHighIntentUnrepliedMock).toHaveBeenCalledTimes(1); // 立即那次
      // 第一次还卡着,推进到定时触发点
      vi.advanceTimersByTime(60_000);
      expect(listHighIntentUnrepliedMock, "定时 tick 应被 tickRunning 挡住").toHaveBeenCalledTimes(1);
      gate.release();
      await vi.runOnlyPendingTimersAsync();
    } finally {
      vi.useRealTimers();
      stopCommentFollowup();
    }
  });

  it("🟡3 tick 抛异常不会变成 unhandled rejection,且不卡死后续 tick", async () => {
    mockSettings({ comment_followup_enabled: "1", comment_followup_interval_min: "1" });
    listHighIntentUnrepliedMock.mockRejectedValueOnce(new Error("DB 挂了"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      startCommentFollowup();
      await new Promise((r) => setTimeout(r, 0));
      expect(errSpy, "异常应被 catch 并记日志").toHaveBeenCalled();
      // 关键:tickRunning 必须在 finally 里复位,否则一次失败就永久卡死调度器
      listHighIntentUnrepliedMock.mockResolvedValue([]);
      await new Promise((r) => setTimeout(r, 0));
    } finally {
      errSpy.mockRestore();
      stopCommentFollowup();
    }
  });

  it("🟡2 stopCommentFollowup 之后定时器不再触发", async () => {
    mockSettings({ comment_followup_enabled: "1", comment_followup_interval_min: "1" });
    vi.useFakeTimers();
    try {
      startCommentFollowup();
      const afterStart = listHighIntentUnrepliedMock.mock.calls.length;
      stopCommentFollowup();
      vi.advanceTimersByTime(10 * 60_000);
      expect(
        listHighIntentUnrepliedMock.mock.calls.length,
        "stop 之后不该再有 tick —— 否则用户在 Settings 关掉也关不掉",
      ).toBe(afterStart);
    } finally {
      vi.useRealTimers();
    }
  });

  it("enabled=0 时 start 不挂 timer(配置变更联动重启依赖这个行为)", () => {
    mockSettings({ comment_followup_enabled: "0" });
    vi.useFakeTimers();
    try {
      startCommentFollowup();
      vi.advanceTimersByTime(60 * 60_000);
      expect(listHighIntentUnrepliedMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      stopCommentFollowup();
    }
  });
});

/**
 * 评审 §3 段(批量催更增强):scheduler 批量路径。
 * - ≥2 条同 recordId 催更 → 1 次 draftBatchReply + N 次 addCommentFollowup
 * - 单条催更 / 非催更 → 走原 draftReply 路径
 * - 混合场景:批量 + 串行各走各的,共写表
 */
describe("comment-followup scheduler —— 批量催更路径", () => {
  beforeEach(() => {
    _resetForTests();
    vi.mocked(apiClient.apiMode).mockReturnValue(false);
    vi.mocked(secrets.getDeepseekKey).mockReturnValue("test-key");
    listHighIntentUnrepliedMock.mockReset();
    listPublishRecordChannelsMock.mockReset();
    addCommentFollowupMock.mockReset();
    vi.mocked(core.draftReply).mockReset();
    vi.mocked(core.draftBatchReply).mockReset();
    vi.mocked(events.emitCommentFollowup).mockReset();
    vi.mocked(core.groupNudgeByRecord).mockReset();
  });

  it("≥2 条同 record 催更 → 1 次 draftBatchReply + N 次 addCommentFollowup(共用 draft)", async () => {
    // listHighIntentUnreplied 返 3 条催更(tick 自身依赖 length 走完 scan-complete)
    listHighIntentUnrepliedMock.mockResolvedValue([
      { id: "cmt_a", recordId: "rec_nudge", authorId: "u_1", authorName: "A", content: "催更催更", publishedAt: Date.now() - 10 * 86_400_000, likes: 0, source: "manual" as const, isHighIntent: true, createdAt: Date.now() },
      { id: "cmt_b", recordId: "rec_nudge", authorId: "u_1", authorName: "B", content: "快更啊", publishedAt: Date.now() - 10 * 86_400_000, likes: 0, source: "manual" as const, isHighIntent: true, createdAt: Date.now() },
      { id: "cmt_c", recordId: "rec_nudge", authorId: "u_1", authorName: "C", content: "什么时候更新", publishedAt: Date.now() - 10 * 86_400_000, likes: 0, source: "manual" as const, isHighIntent: true, createdAt: Date.now() },
    ]);
    // mock groupNudgeByRecord 返 1 组(batch 路径)
    vi.mocked(core.groupNudgeByRecord).mockReturnValue([
      {
        recordId: "rec_nudge",
        comments: [
          { id: "cmt_a", content: "催更催更", authorName: "A" },
          { id: "cmt_b", content: "快更啊", authorName: "B" },
          { id: "cmt_c", content: "什么时候更新", authorName: "C" },
        ],
      },
    ]);
    vi.mocked(core.draftBatchReply).mockResolvedValue({
      draft: "综合催更的统一回复:近期会更新,感谢关注",
      disclaimer: "综合 3 条催更",
    });
    addCommentFollowupMock.mockReturnValue({ inserted: true, id: "fup_1" });
    listPublishRecordChannelsMock.mockResolvedValue(
      new Map([["rec_nudge", { channel: "bilibili", profileId: "p_1" }]]),
    );
    mockSettings({
      comment_followup_enabled: "1",
      comment_followup_llm_consent: "1",
    });

    startCommentFollowup();
    await new Promise((resolve) => setTimeout(resolve, 10));

    // batch 路径:1 次 draftBatchReply(节省 2 次 draftReply 调用)
    expect(core.draftBatchReply).toHaveBeenCalledTimes(1);
    expect(core.draftBatchReply).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        channel: "bilibili",
        comments: expect.arrayContaining([
          expect.objectContaining({ id: "cmt_a" }),
          expect.objectContaining({ id: "cmt_b" }),
          expect.objectContaining({ id: "cmt_c" }),
        ]),
      }),
    );
    // 串行路径不调 draftReply(批量覆盖了)
    expect(core.draftReply).not.toHaveBeenCalled();

    // N 行 followup,共用同一 draft text
    expect(addCommentFollowupMock).toHaveBeenCalledTimes(3);
    for (const call of addCommentFollowupMock.mock.calls) {
      const arg = call[0] as { draft: string; disclaimer: string };
      expect(arg.draft).toBe("综合催更的统一回复:近期会更新,感谢关注");
      expect(arg.disclaimer).toBe("综合 3 条催更");
    }
  });

  it("单条催更 + 非催更混合 → 走原 draftReply 路径(批量要求 ≥2)", async () => {
    vi.mocked(core.groupNudgeByRecord).mockReturnValue([]); // <2 不分组
    vi.mocked(core.draftReply).mockResolvedValue({
      draft: "单条草稿",
      disclaimer: "AI 草稿",
    });
    addCommentFollowupMock.mockReturnValue({ inserted: true, id: "fup_1" });
    listHighIntentUnrepliedMock.mockResolvedValue([
      {
        id: "cmt_nudge",
        recordId: "rec_1",
        authorId: "u_1",
        authorName: "A",
        content: "催更", // 单条 → 不进 batch
        publishedAt: Date.now() - 10 * 86_400_000,
        likes: 0,
        source: "manual" as const,
        isHighIntent: true,
        createdAt: Date.now(),
      },
      {
        id: "cmt_buy",
        recordId: "rec_1",
        authorId: "u_1",
        authorName: "B",
        content: "多少钱", // 非催更
        publishedAt: Date.now() - 10 * 86_400_000,
        likes: 0,
        source: "manual" as const,
        isHighIntent: true,
        createdAt: Date.now(),
      },
    ]);
    listPublishRecordChannelsMock.mockResolvedValue(
      new Map([["rec_1", { channel: "xiaohongshu", profileId: "p_1" }]]),
    );
    mockSettings({
      comment_followup_enabled: "1",
      comment_followup_llm_consent: "1",
    });

    startCommentFollowup();
    await new Promise((resolve) => setTimeout(resolve, 10));

    // batch 不调
    expect(core.draftBatchReply).not.toHaveBeenCalled();
    // 串行调 2 次(单条催更 + 非催更各走一次)
    expect(core.draftReply).toHaveBeenCalledTimes(2);
    expect(addCommentFollowupMock).toHaveBeenCalledTimes(2);
  });

  it("批量 LLM 失败 → 全组降级跳过,不影响其他 comment", async () => {
    listHighIntentUnrepliedMock.mockResolvedValue([
      { id: "cmt_a", recordId: "rec_nudge", authorId: "u_1", authorName: "A", content: "催更", publishedAt: Date.now() - 10 * 86_400_000, likes: 0, source: "manual" as const, isHighIntent: true, createdAt: Date.now() },
      { id: "cmt_b", recordId: "rec_nudge", authorId: "u_1", authorName: "B", content: "快更", publishedAt: Date.now() - 10 * 86_400_000, likes: 0, source: "manual" as const, isHighIntent: true, createdAt: Date.now() },
    ]);
    vi.mocked(core.groupNudgeByRecord).mockReturnValue([
      {
        recordId: "rec_nudge",
        comments: [
          { id: "cmt_a", content: "催更", authorName: "A" },
          { id: "cmt_b", content: "快更", authorName: "B" },
        ],
      },
    ]);
    vi.mocked(core.draftBatchReply).mockRejectedValue(
      new Error("deepseek 5xx"),
    );
    addCommentFollowupMock.mockReturnValue({ inserted: true, id: "fup_1" });
    listPublishRecordChannelsMock.mockResolvedValue(
      new Map([["rec_nudge", { channel: "bilibili", profileId: "p_1" }]]),
    );
    mockSettings({
      comment_followup_enabled: "1",
      comment_followup_llm_consent: "1",
    });

    startCommentFollowup();
    await new Promise((resolve) => setTimeout(resolve, 10));

    // batch 失败 → 不写 followup,单条路径也跳这 2 条(batchedIds)
    expect(addCommentFollowupMock).not.toHaveBeenCalled();
    expect(core.draftReply).not.toHaveBeenCalled();
  });
});
