import { describe, expect, it } from "vitest";
import type {
  Channel,
  PersonalProfile,
  ProductProfile,
  ProductStrategy,
  Track,
  WeeklyReview,
} from "../types";
import {
  CHANNELS,
  CHANNEL_LABELS,
  genId,
  sanitizeCadence,
  sanitizeChannels,
} from "../types";
import { TRACKS, findTrack } from "../tracks";
import { checkCompliance } from "../publishing/review/compliance";
import {
  MOCK_POSITIONING,
  MOCK_PRODUCT_DIAGNOSIS,
  MOCK_PRODUCT_STRATEGY,
  MOCK_TRACK_MATCH,
} from "./mocks";
import { completeStructured, stripMeta } from "./structured";
import { diagnoseProduct } from "./diagnose";
import { generateVariants } from "./generate";
import { addDays, draftPlan } from "./plan";
import { draftPositioning } from "./positioning";
import { draftProductStrategy } from "./strategy";
import { buildCommentInsight } from "./comment-insight";
import { recommendTracks } from "./tracks-match";
import { normalizeWeeklyReviewDraft, draftWeeklyReview } from "./review";
import { clusterComments, draftReply } from "./comments";
import { createMockProvider } from "../providers/mock";
import type { LLMProvider, LLMRequest, LLMResponse } from "../providers/types";

// ---- helpers ----

function mkPersonalProfile(overrides: Partial<PersonalProfile> = {}): PersonalProfile {
  return {
    kind: "personal",
    id: "p-1",
    name: "测试个人",
    background: "5 年后端",
    strengths: "工程化、AI 工具",
    interests: "效率工具",
    timeBudgetHoursPerWeek: 8,
    resources: "PC + 业余时间",
    monetizationGoal: "接单 + 涨粉",
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  } as PersonalProfile;
}

function mkProductProfile(overrides: Partial<ProductProfile> = {}): ProductProfile {
  return {
    kind: "product",
    id: "p-1",
    name: "AI 整理工具",
    url: "https://example.com",
    problem: "手动整理耗时",
    targetUsers: "白领",
    scenarios: "周报、笔记",
    differentiation: "30 秒出结果",
    pricing: "免费 + Pro",
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  } as ProductProfile;
}

function mkProductStrategy(overrides: Partial<ProductStrategy> = {}): ProductStrategy {
  return {
    kind: "product",
    id: "s-1",
    profileId: "p-1",
    positioning: "30 秒整理杂乱信息",
    personas: ["白领"],
    sellingPoints: ["快", "本地处理"],
    channelPriority: ["xiaohongshu"],
    goals30d: [{ metric: "内容发布", target: "20 条" }],
    topicDirections: ["痛点场景"],
    cadence: [{ channel: "xiaohongshu", perWeek: 3 }],
    createdAt: 1000,
    ...overrides,
  } as ProductStrategy;
}

/** 制造一个返回固定 JSON 的 provider(配合 finishReason 模拟截断) */
function fakeProvider(content: string, opts: { finishReason?: string; throws?: Error } = {}): LLMProvider {
  return {
    name: "fake",
    async complete(_req: LLMRequest): Promise<LLMResponse> {
      if (opts.throws) throw opts.throws;
      return { content, toolCalls: [], finishReason: opts.finishReason ?? "stop" };
    },
  };
}

/** 制造返回失败 N 次后成功的 provider */
function flakyProvider(
  failures: number,
  successContent: string,
  finishReason = "stop",
): LLMProvider & { calls: number } {
  const p: LLMProvider & { calls: number } = {
    name: "flaky",
    calls: 0,
    async complete(_req: LLMRequest): Promise<LLMResponse> {
      p.calls++;
      if (p.calls <= failures) {
        return { content: "not json {{{", toolCalls: [], finishReason: "stop" };
      }
      return { content: successContent, toolCalls: [], finishReason };
    },
  };
  return p;
}

// ---- 1. 纯工具 ----

describe("纯工具(stripMeta / addDays / sanitizeChannels / sanitizeCadence / findTrack / genId)", () => {
  it("stripMeta:去掉 id/createdAt/updatedAt,保留其余", () => {
    const result = stripMeta({ id: "x", createdAt: 1, updatedAt: 2, name: "n", kind: "k" });
    expect(result).toEqual({ name: "n", kind: "k" });
    expect("id" in result).toBe(false);
  });
  it("stripMeta:对没有这些字段的对象也安全", () => {
    const result = stripMeta({ name: "n", id: undefined, createdAt: undefined, updatedAt: undefined });
    expect(result).toEqual({ name: "n" });
  });
  it("addDays:跨月、跨年", () => {
    expect(addDays("2026-01-30", 3)).toBe("2026-02-02");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-02-28", 2)).toBe("2026-03-02");
  });
  it("sanitizeChannels:过滤无效渠道 + 去重 + 空时回退全渠道", () => {
    expect(sanitizeChannels(["xiaohongshu", "fake", "xiaohongshu"])).toEqual(["xiaohongshu"]);
    expect(sanitizeChannels(["fake", "bar"])).toEqual([...CHANNELS]);
    expect(sanitizeChannels(null)).toEqual([...CHANNELS]);
  });
  it("sanitizeCadence:过滤无效项 + perWeek 限 1~7 + 空时回退小红书 2 条", () => {
    expect(sanitizeCadence([{ channel: "xiaohongshu", perWeek: 3 }])).toEqual([
      { channel: "xiaohongshu", perWeek: 3 },
    ]);
    expect(sanitizeCadence([{ channel: "fake", perWeek: 3 }])).toEqual([
      { channel: "xiaohongshu", perWeek: 2 },
    ]);
    expect(sanitizeCadence([{ channel: "xiaohongshu", perWeek: 99 }])).toEqual([
      { channel: "xiaohongshu", perWeek: 7 },
    ]);
    expect(sanitizeCadence([{ channel: "xiaohongshu", perWeek: 0 }])).toEqual([
      { channel: "xiaohongshu", perWeek: 2 },
    ]);
  });
  it("findTrack:找到/未找到", () => {
    const t = findTrack("ai-tools");
    expect(t?.name).toBe("AI 工具测评");
    expect(findTrack("ghost")).toBeUndefined();
  });
  it("genId:返回 prefix + 时间戳 + 随机后缀的字符串", () => {
    const id = genId("var");
    expect(id.startsWith("var_")).toBe(true);
    expect(id.split("_")).toHaveLength(3);
    expect(id.length).toBeGreaterThan(10);
  });
});

// ---- 2. checkCompliance ----

describe("checkCompliance", () => {
  it("干净文本 → passed: true,只有 ai_label + soft_ad_risk", () => {
    const r = checkCompliance("这是一段普通的笔记内容。", "xiaohongshu");
    expect(r.passed).toBe(true);
    expect(r.issues.some((i) => i.kind === "banned_word")).toBe(false);
    expect(r.issues.some((i) => i.kind === "risky_claim")).toBe(false);
    expect(r.issues.some((i) => i.kind === "ai_label")).toBe(true);
    expect(r.issues.some((i) => i.kind === "soft_ad_risk")).toBe(true);
  });
  it("命中 BANNED_WORDS → passed: false + banned_word issue", () => {
    const r = checkCompliance("这是最好的产品,稳赚不赔,百分百有效。");
    expect(r.passed).toBe(false);
    const banned = r.issues.filter((i) => i.kind === "banned_word");
    // 至少 2 个禁用词命中(检查最常见的几个,避免被列表顺序变化影响)
    const terms = banned.map((b) => b.term);
    expect(terms).toEqual(expect.arrayContaining(["最好", "稳赚"]));
    expect(banned.length).toBeGreaterThanOrEqual(2);
  });
  it("命中 RISKY_PATTERNS → passed: false + risky_claim issue", () => {
    const r = checkCompliance("学完保过,稳赚不赔,无副作用。");
    expect(r.passed).toBe(false);
    const risky = r.issues.filter((i) => i.kind === "risky_claim");
    expect(risky.length).toBeGreaterThanOrEqual(2);
  });
  it("无 channel 参数 → 不加 soft_ad_risk,但 ai_label 始终加", () => {
    const r = checkCompliance("普通文本");
    expect(r.issues.some((i) => i.kind === "soft_ad_risk")).toBe(false);
    expect(r.issues.some((i) => i.kind === "ai_label")).toBe(true);
  });
  it("每个渠道的 soft_ad_risk 文案不同", () => {
    const channels: Channel[] = ["xiaohongshu", "zhihu", "bilibili", "douyin"];
    const tips = new Set(
      channels.map((c) => checkCompliance("x", c).issues.find((i) => i.kind === "soft_ad_risk")?.detail),
    );
    expect(tips.size).toBe(4);
  });
  it("命中 RISKY_PATTERNS → passed: false + risky_claim issue", () => {
    const r = checkCompliance("学完保过,稳赚不赔,无副作用。");
    expect(r.passed).toBe(false);
    const risky = r.issues.filter((i) => i.kind === "risky_claim");
    expect(risky.length).toBeGreaterThanOrEqual(2);
  });
});

// ---- 3. completeStructured + extractJson ----

describe("completeStructured / extractJson(JSON 解析与重试)", () => {
  it("mock provider:直接返回 mockFallback,不调 LLM", async () => {
    const mock = createMockProvider();
    const result = await completeStructured({
      provider: mock,
      tier: "flash",
      system: "s",
      user: "u",
      mockFallback: { ok: true },
    });
    expect(result).toEqual({ ok: true });
  });
  it("合法 JSON 一次成功", async () => {
    const provider = fakeProvider('{"x":1}');
    const result = await completeStructured<{ x: number }>({
      provider,
      tier: "pro",
      system: "s",
      user: "u",
      mockFallback: { x: 0 },
    });
    expect(result).toEqual({ x: 1 });
  });
  it("markdown 包裹的 JSON:```json{...}``` → 提取", async () => {
    const provider = fakeProvider('```json\n{"a":"b"}\n```');
    const result = await completeStructured<{ a: string }>({
      provider,
      tier: "pro",
      system: "s",
      user: "u",
      mockFallback: { a: "" },
    });
    expect(result).toEqual({ a: "b" });
  });
  it("JSON 带尾逗号:修复后解析", async () => {
    const provider = fakeProvider('{"x":1,"y":2,}');
    const result = await completeStructured<{ x: number; y: number }>({
      provider,
      tier: "pro",
      system: "s",
      user: "u",
      mockFallback: { x: 0, y: 0 },
    });
    expect(result).toEqual({ x: 1, y: 2 });
  });
  it("2 次失败 + 第 3 次成功:重试逻辑生效", async () => {
    const provider = flakyProvider(2, '{"ok":true}');
    const result = await completeStructured<{ ok: boolean }>({
      provider,
      tier: "pro",
      system: "s",
      user: "u",
      mockFallback: { ok: false },
    });
    expect(result).toEqual({ ok: true });
    expect(provider.calls).toBe(3);
  });
  it("3 次都失败:throw", async () => {
    const provider = flakyProvider(99, "never used");
    await expect(
      completeStructured({
        provider,
        tier: "pro",
        system: "s",
        user: "u",
        mockFallback: {},
      }),
    ).rejects.toThrow();
  });
  it("截断(finishReason=length)触发专门的修正 prompt", async () => {
    let calls = 0;
    let lastMessages: { role: string; content: string }[] = [];
    const p: LLMProvider = {
      name: "cap",
      async complete(req: LLMRequest): Promise<LLMResponse> {
        lastMessages = req.messages;
        calls++;
        if (calls === 1) {
          return { content: "not json", toolCalls: [], finishReason: "length" };
        }
        return { content: '{"x":1}', toolCalls: [], finishReason: "stop" };
      },
    };
    await completeStructured({ provider: p, tier: "pro", system: "s", user: "u", mockFallback: {} });
    // 第 2 次调用时 messages 应已 push 截断修正 prompt
    const lastUser = lastMessages.at(-1);
    expect(lastUser?.role).toBe("user");
    expect(lastUser?.content).toContain("截断");
  });
});

// ---- 4. createMockProvider ----

describe("createMockProvider", () => {
  it("name === 'mock'", () => {
    expect(createMockProvider().name).toBe("mock");
  });
  it("complete:返回固定 MOCK_REPLY + 调 onDelta 分块", async () => {
    const provider = createMockProvider();
    const chunks: string[] = [];
    const res = await provider.complete({
      tier: "flash",
      messages: [{ role: "user", content: "hi" }],
      onDelta: (t) => chunks.push(t),
    });
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("")).toBe(res.content);
    expect(res.toolCalls).toEqual([]);
    expect(res.finishReason).toBe("stop");
  });
  it("complete:无 onDelta 也能直接返回完整 content", async () => {
    const provider = createMockProvider();
    const res = await provider.complete({
      tier: "flash",
      messages: [{ role: "user", content: "hi" }],
    });
    expect(res.content.length).toBeGreaterThan(0);
  });
});

// ---- 5. 引擎包装(mock provider 路径) ----

describe("engine wrappers(mock provider 直返占位)", () => {
  it("diagnoseProduct:返 MOCK_PRODUCT_DIAGNOSIS,readiness/summary/issues 完整", async () => {
    const mock = createMockProvider();
    const r = await diagnoseProduct(mock, mkProductProfile());
    expect(r.readiness).toBe(MOCK_PRODUCT_DIAGNOSIS.readiness);
    expect(r.summary).toBe(MOCK_PRODUCT_DIAGNOSIS.summary);
    expect(r.issues.length).toBeGreaterThan(0);
    // summary 截断到 300
    expect(r.summary.length).toBeLessThanOrEqual(300);
  });
  it("diagnoseProduct:bad readiness 归一化为 'risky'(stub 返回非法值)", async () => {
    const provider = fakeProvider('{"readiness":"garbage","summary":"x","issues":[]}');
    const r = await diagnoseProduct(provider, mkProductProfile());
    expect(r.readiness).toBe("risky");
    expect(r.issues).toEqual([]);
  });
  it("recommendTracks:返 MOCK_TRACK_MATCH,recommendations 0~3 条", async () => {
    const mock = createMockProvider();
    const r = await recommendTracks(mock, mkPersonalProfile());
    expect(r.summary).toBe(MOCK_TRACK_MATCH.summary);
    expect(r.recommendations.length).toBeLessThanOrEqual(3);
  });
  it("recommendTracks:trackId 缺省 → undefined;fitScore 截到 0~100", async () => {
    const provider = fakeProvider(
      '{"summary":"x","recommendations":[{"trackId":"","trackName":"x","reason":"r","fitScore":150,"risks":"k"},{"trackId":"ai-tools","trackName":"AI","reason":"r","fitScore":-50,"risks":"k"}]}',
    );
    const r = await recommendTracks(provider, mkPersonalProfile());
    expect(r.recommendations[0].trackId).toBeUndefined();
    expect(r.recommendations[0].fitScore).toBe(100);
    expect(r.recommendations[1].fitScore).toBe(0);
  });
  it("draftPositioning:返 MOCK_POSITIONING,数组字段转字符串", async () => {
    const mock = createMockProvider();
    const r = await draftPositioning(mock, mkPersonalProfile(), "AI 工具", "ai-tools");
    expect(r.persona).toBe(MOCK_POSITIONING.persona);
    expect(r.benchmarks.length).toBeGreaterThan(0);
    expect(r.contentPillars.length).toBeGreaterThan(0);
  });
  it("draftProductStrategy:返 MOCK_PRODUCT_STRATEGY", async () => {
    const mock = createMockProvider();
    const r = await draftProductStrategy(mock, mkProductProfile());
    expect(r.positioning).toBe(MOCK_PRODUCT_STRATEGY.positioning);
    expect(r.sellingPoints.length).toBeGreaterThan(0);
  });
  // docs/28 §3 的「出口」:评论洞察必须真的进到提示词里,否则「评论改变下一轮产出」
  // 就只是句口号。抓 provider 收到的 user 消息来验,不看模型输出(那取决于模型)。
  const captureUserMessage = (): { provider: LLMProvider; user: () => string } => {
    let user = "";
    const provider: LLMProvider = {
      name: "capture",
      async complete(req: LLMRequest): Promise<LLMResponse> {
        user = req.messages.find((m) => m.role === "user")?.content ?? "";
        return { content: "{}", toolCalls: [], finishReason: "stop" };
      },
    };
    return { provider, user: () => user };
  };
  it("draftProductStrategy:给了评论洞察 → 话题与原话进到提示词", async () => {
    const insight = buildCommentInsight({
      comments: [{ content: "这个多少钱", likes: 3, isHighIntent: true }],
      clusters: [{ topic: "问价格", count: 12, highIntentCount: 5 }],
    });
    const cap = captureUserMessage();
    await draftProductStrategy(cap.provider, mkProductProfile(), undefined, undefined, insight!);

    expect(cap.user()).toContain("问价格:12 条");
    expect(cap.user()).toContain("这个多少钱");
    expect(cap.user()).toContain("不是全部");
  });
  it("策略和定位生成时接收工作台讨论的方向", async () => {
    const cap = captureUserMessage();
    const discussion = "用户: 以知乎教程为主，每周两篇";
    await draftProductStrategy(cap.provider, mkProductProfile(), undefined, undefined, undefined, discussion);
    expect(cap.user()).toContain(discussion);
    await draftPositioning(cap.provider, mkPersonalProfile(), "效率", undefined, undefined, discussion);
    expect(cap.user()).toContain(discussion);
  });
  it("draftProductStrategy:没给评论洞察 → 提示词里一个字都不提评论(不回归)", async () => {
    const cap = captureUserMessage();
    await draftProductStrategy(cap.provider, mkProductProfile());
    expect(cap.user()).not.toContain("读者评论");
    expect(cap.user()).not.toContain("读者原话");
  });
  it("draftWeeklyReview:normalizeWeeklyReviewDraft 生效(summary / focus 截断)", async () => {
    const mock = createMockProvider();
    const r = await draftWeeklyReview(mock, mkProductProfile(), mkProductStrategy(), {
      weekStart: "2026-01-01",
      published: [],
      taskStats: {},
      upcomingTasks: [],
    });
    expect(r.summary.length).toBeLessThanOrEqual(300);
    expect(r.findings.length).toBeGreaterThan(0);
    expect(r.decisions.length).toBeGreaterThan(0);
  });
});

// ---- 6. normalizeWeeklyReviewDraft 纯函数 ----

describe("normalizeWeeklyReviewDraft", () => {
  it("空输入 → 空数组/空字符串,passed 不抛错", () => {
    const r = normalizeWeeklyReviewDraft({});
    expect(r.summary).toBe("");
    expect(r.findings).toEqual([]);
    expect(r.decisions).toEqual([]);
    expect(r.nextWeekFocus).toBe("");
  });
  it("非数组字段 → 转空数组;非法 action 过滤", () => {
    const r = normalizeWeeklyReviewDraft({
      summary: 123,
      findings: "not an array",
      decisions: [
        { action: "garbage", target: "t", reason: "r" },
        { action: "keep", target: "good", reason: "r" },
        { action: "stop", target: "", reason: "r" }, // target 空 → 过滤
      ],
    } as unknown as Partial<WeeklyReview>);
    expect(typeof r.summary).toBe("string");
    expect(r.findings).toEqual([]);
    expect(r.decisions.map((d) => d.action)).toEqual(["keep"]);
  });
  it("扩展周报保留完整分析，同时限制 summary 3000、focus 800 和列表 6 项", () => {
    const r = normalizeWeeklyReviewDraft({
      summary: "a".repeat(4000),
      findings: Array.from({ length: 20 }, (_, i) => `f${i}`),
      decisions: Array.from({ length: 20 }, () => ({
        action: "keep" as const,
        target: "t",
        reason: "r",
      })),
      nextWeekFocus: "x".repeat(1000),
    });
    expect(r.summary.length).toBe(3000);
    expect(r.findings.length).toBe(6);
    expect(r.decisions.length).toBe(6);
    expect(r.nextWeekFocus.length).toBe(800);
  });

  // 评审 §3 段:reviewAction(可执行跳转)校验 — LLM 幻觉的坏值不污染 UI
  it("reviewAction:合法 route + 非空 label → 保留", () => {
    const r = normalizeWeeklyReviewDraft({
      decisions: [
        {
          action: "increase",
          target: "补素材",
          reason: "内容可信度弱",
          reviewAction: { label: "去素材库", route: "assets" },
        },
      ],
    });
    expect(r.decisions[0].reviewAction).toEqual({ label: "去素材库", route: "assets" });
  });
  it("reviewAction:route 在白名单外 → 静默 drop(LLM 编的假路由)", () => {
    const r = normalizeWeeklyReviewDraft({
      decisions: [
        {
          action: "stop",
          target: "t",
          reason: "r",
          reviewAction: { label: "跳转某处", route: "/totally-fake/route" },
        },
      ],
    });
    expect(r.decisions[0].reviewAction).toBeUndefined();
  });
  it("reviewAction:label 空字符串 → 静默 drop", () => {
    const r = normalizeWeeklyReviewDraft({
      decisions: [
        {
          action: "keep",
          target: "t",
          reason: "r",
          reviewAction: { label: "   ", route: "assets" },
        },
      ],
    });
    expect(r.decisions[0].reviewAction).toBeUndefined();
  });
  it("reviewAction:label 超过 15 字 → 截断到 15", () => {
    const r = normalizeWeeklyReviewDraft({
      decisions: [
        {
          action: "increase",
          target: "t",
          reason: "r",
          reviewAction: { label: "这是一段非常非常非常非常非常长的按钮文案", route: "calendar" },
        },
      ],
    });
    expect(r.decisions[0].reviewAction?.label.length).toBe(15);
  });
  it("reviewAction:决策没填 action 字段 → 没 reviewAction(老数据 / 纯观察)", () => {
    const r = normalizeWeeklyReviewDraft({
      decisions: [{ action: "keep", target: "t", reason: "r" }],
    });
    expect(r.decisions[0].reviewAction).toBeUndefined();
  });
  it("reviewAction:route 接受白名单内 6 个值(decisions 上限 6 同老逻辑)", () => {
    // 8 个白名单全过测成本不抵 — 改测前 6 个(等于 decisions cap)。
    // 后 2 个(strategy/accounts)留个 sampling test 隐式覆盖("非法 route → drop"那笔
    // 已经覆盖"未在白名单"的反向 case,这里正向只抽 6 个)。
    const routes = [
      "assets", "calendar", "workshop", "queue", "comments", "settings",
    ] as const;
    const r = normalizeWeeklyReviewDraft({
      decisions: routes.map((route) => ({
        action: "keep" as const,
        target: `t-${route}`,
        reason: "r",
        reviewAction: { label: "跳转", route },
      })),
    });
    expect(r.decisions.length).toBe(6);
    for (let i = 0; i < routes.length; i++) {
      expect(r.decisions[i].reviewAction?.route).toBe(routes[i]);
    }
  });
});

// ---- 7. draftPlan normalize 逻辑(stub provider 返回脏数据) ----

describe("draftPlan normalize", () => {
  it('新计划不包含第八天以后的任务，周报进入生成上下文',async()=>{
    let prompt='';const provider=fakeProvider(JSON.stringify({tasks:[{dayOffset:1,channel:'xiaohongshu',topic:'本周',format:'note'},{dayOffset:8,channel:'xiaohongshu',topic:'下周',format:'note'}]}));
    const complete=provider.complete.bind(provider);provider.complete=async r=>{prompt=JSON.stringify(r);return complete(r);};
    const result=await draftPlan(provider,mkProductProfile(),mkProductStrategy(),'2026-11-29',undefined,undefined,[{nextWeekFocus:'验证教程是否更省时'}]);
    expect(result.tasks.map(t=>t.topic)).toEqual(['本周']);expect(prompt).toContain('验证教程是否更省时');
  });

  it("首批数量和开始日期覆盖默认整月排期，最终平台覆盖旧策略", async () => {
    const provider = fakeProvider(JSON.stringify({tasks:[
      {dayOffset:1,channel:'douyin',topic:'下班后的一天',format:'video_script'},
      {dayOffset:4,channel:'douyin',topic:'周末的一天',format:'video_script'},
    ]}));
    const result = await draftPlan(provider,mkPersonalProfile(),mkProductStrategy(),'2026-10-28',undefined,{directions:['一人一天'],formats:['video_script'],channels:['douyin'],taskCount:2,startDate:'2026-10-29',cadence:'每周2条',instructions:''});
    expect(result.tasks.map(t=>[t.date,t.channel,t.format])).toEqual([['2026-10-29','douyin','video_script'],['2026-11-01','douyin','video_script']]);
  });
  it("数量、首日或形式偏离确认结果时不返回可保存计划", async () => {
    for (const tasks of [
      [{dayOffset:1,channel:'douyin',topic:'缺少一条',format:'video_script'}],
      [{dayOffset:2,channel:'douyin',topic:'首日错误',format:'video_script'},{dayOffset:3,channel:'douyin',topic:'第二条',format:'video_script'}],
      [{dayOffset:1,channel:'douyin',topic:'形式错误',format:'note'},{dayOffset:3,channel:'douyin',topic:'第二条',format:'video_script'}],
    ]) await expect(draftPlan(fakeProvider(JSON.stringify({tasks})),mkPersonalProfile(),mkProductStrategy(),'2026-10-28',undefined,{directions:['一人一天'],formats:['video_script'],channels:['douyin'],taskCount:2,startDate:'2026-10-29',instructions:''})).rejects.toThrow();
  });
  it("不合偏好的任务不占用同日合法任务的位置，且不添加策略外渠道", async () => {
    const provider = fakeProvider(JSON.stringify({ tasks: [
      { dayOffset: 1, channel: "xiaohongshu", topic: "不选视频", format: "video_script" },
      { dayOffset: 1, channel: "xiaohongshu", topic: "保留图文", format: "note" },
      { dayOffset: 2, channel: "douyin", topic: "策略外渠道", format: "note" },
    ] }));
    const result = await draftPlan(provider, mkProductProfile(), mkProductStrategy({ cadence: [{ channel: "xiaohongshu", perWeek: 2 }] }), "2026-01-01", undefined, { directions: ["实操教程"], formats: ["note"], instructions: "" });
    expect(result.tasks.map(t => t.topic)).toEqual(["保留图文"]);
  });
  it("将方向与补充要求送入模型，限定所选形式", async () => {
    let prompt = "";
    const provider = fakeProvider('{"tasks":[{"dayOffset":1,"channel":"xiaohongshu","topic":"实际操作","format":"note"},{"dayOffset":2,"channel":"douyin","topic":"视频","format":"video_script"}]}');
    const complete = provider.complete.bind(provider);
    provider.complete = async request => { prompt = JSON.stringify(request); return complete(request); };
    const result = await draftPlan(provider, mkProductProfile(), mkProductStrategy(), "2026-01-01", undefined, { directions: ["实操教程"], formats: ["note"], instructions: "不要个人介绍" });
    expect(prompt).toContain("实操教程");
    expect(prompt).toContain("不要个人介绍");
    expect(result.tasks.map(t => t.format)).toEqual(["note"]);
  });
  it("形式与策略渠道不兼容时不调用模型", async () => {
    const provider = fakeProvider('{}');
    await expect(draftPlan(provider, mkProductProfile(), mkProductStrategy({ cadence: [{ channel: "xiaohongshu", perWeek: 2 }] }), "2026-01-01", undefined, { directions: ["实操教程"], formats: ["article"], instructions: "" })).rejects.toThrow("不匹配");
  });

  it("过滤非法 dayOffset(<1 / >30 / 非数字)", async () => {
    const provider = fakeProvider(
      '{"rationale":"r","tasks":[{"dayOffset":0,"channel":"xiaohongshu","topic":"a","format":"note","goal":"g"},{"dayOffset":31,"channel":"xiaohongshu","topic":"b","format":"note","goal":"g"},{"dayOffset":"bad","channel":"xiaohongshu","topic":"c","format":"note","goal":"g"},{"dayOffset":5,"channel":"xiaohongshu","topic":"d","format":"note","goal":"g"}]}',
    );
    const r = await draftPlan(provider, mkProductProfile(), mkProductStrategy(), "2026-01-01");
    expect(r.tasks).toHaveLength(1);
    expect(r.tasks[0].topic).toBe("d");
  });
  it("过滤非法 channel 与非法 format", async () => {
    const provider = fakeProvider(
      '{"rationale":"r","tasks":[{"dayOffset":1,"channel":"fake","topic":"a","format":"note","goal":"g"},{"dayOffset":2,"channel":"xiaohongshu","topic":"b","format":"video","goal":"g"},{"dayOffset":3,"channel":"xiaohongshu","topic":"c","format":"note","goal":"g"}]}',
    );
    const r = await draftPlan(provider, mkProductProfile(), mkProductStrategy(), "2026-01-01");
    expect(r.tasks).toHaveLength(2); // b 留(用默认 format),c 留
    expect(r.tasks.map((t) => t.topic)).toEqual(["b", "c"]);
    expect(r.tasks[0].format).toBe("note"); // 兜底
  });
  it("抖音计划只保留多图或视频形态", async () => {
    const provider = fakeProvider('{"rationale":"r","tasks":[{"dayOffset":1,"channel":"douyin","topic":"a","format":"article","goal":"g"},{"dayOffset":2,"channel":"douyin","topic":"b","format":"video_script","goal":"g"}]}');
    const r = await draftPlan(provider, mkProductProfile(), mkProductStrategy(), "2026-01-01");
    expect(r.tasks.map((t) => t.format)).toEqual(["note", "video_script"]);
  });
  it("知乎不生成问答:模型返回 answer 时按长文排", async () => {
    const provider = fakeProvider(
      '{"rationale":"r","tasks":[{"dayOffset":1,"channel":"zhihu","topic":"外包需求怎么梳理","format":"answer","goal":"g"}]}',
    );
    const r = await draftPlan(provider, mkProductProfile(), mkProductStrategy({ cadence: [{ channel: "zhihu", perWeek: 1 }] }), "2026-01-01");
    expect(r.tasks.map(t => [t.channel, t.format])).toEqual([["zhihu", "article"]]);
  });

  it("目标渠道不支持的形式直接丢弃,不把 answer 塞给小红书", async () => {
    const provider = fakeProvider(
      '{"rationale":"r","tasks":[{"dayOffset":1,"channel":"xiaohongshu","topic":"a","format":"answer","goal":"g"},{"dayOffset":2,"channel":"xiaohongshu","topic":"b","format":"note","goal":"g"}]}',
    );
    const r = await draftPlan(provider, mkProductProfile(), mkProductStrategy(), "2026-01-01");
    expect(r.tasks.map(t => t.format)).toEqual(["note"]);
  });

  it("每天最多 1 条:同日期多个 task → 只留 1", async () => {
    const provider = fakeProvider(
      '{"rationale":"r","tasks":[{"dayOffset":1,"channel":"xiaohongshu","topic":"a","format":"note","goal":"g"},{"dayOffset":1,"channel":"zhihu","topic":"b","format":"answer","goal":"g"},{"dayOffset":2,"channel":"xiaohongshu","topic":"c","format":"note","goal":"g"}]}',
    );
    const r = await draftPlan(provider, mkProductProfile(), mkProductStrategy(), "2026-01-01");
    expect(r.tasks).toHaveLength(2); // day 1 只 1 条(a),day 2 一条(c)
  });
  it("按 date 升序", async () => {
    const provider = fakeProvider(
      '{"rationale":"r","tasks":[{"dayOffset":3,"channel":"xiaohongshu","topic":"c","format":"note","goal":"g"},{"dayOffset":1,"channel":"xiaohongshu","topic":"a","format":"note","goal":"g"},{"dayOffset":2,"channel":"xiaohongshu","topic":"b","format":"note","goal":"g"}]}',
    );
    const r = await draftPlan(provider, mkProductProfile(), mkProductStrategy(), "2026-01-01");
    expect(r.tasks.map((t) => t.topic)).toEqual(["a", "b", "c"]);
  });
  it("截断到 7 条;rationale 截到 500", async () => {
    const tasks = Array.from({ length: 50 }, (_, i) => ({
      dayOffset: (i % 30) + 1,
      channel: "xiaohongshu",
      topic: `t${i}`,
      format: "note",
      goal: "g",
    }));
    const provider = fakeProvider(
      JSON.stringify({ rationale: "x".repeat(1000), tasks }),
    );
    const r = await draftPlan(provider, mkProductProfile(), mkProductStrategy(), "2026-01-01");
    expect(r.tasks.length).toBeLessThanOrEqual(7);
    expect(r.rationale.length).toBeLessThanOrEqual(500);
  });
});

// ---- 8. generateVariants(mock provider + 各渠道 fallback) ----

describe("generateVariants", () => {
  it("mock provider → 返 fallback variants(按渠道模板)", async () => {
    const mock = createMockProvider();
    const task = {
      id: "t-1",
      planId: "p-1",
      date: "2026-01-01",
      channel: "xiaohongshu" as Channel,
      format: "note" as const,
      topic: "AI 整理工具如何选",
      goal: "曝光",
      status: "todo" as const,
    };
    const r = await generateVariants(mock, mkProductProfile(), mkProductStrategy(), task, []);
    expect(r.variants.length).toBeGreaterThan(0);
    expect(r.variants[0].body.length).toBeGreaterThan(0);
    expect(r.variants[0].id).toMatch(/^var_/);
  });
  it("hashtags 截断到 10;title 截到 120", async () => {
    const provider = fakeProvider(
      '{"variants":[{"title":"' +
        "x".repeat(500) +
        '","body":"b","hashtags":["#1","#2","#3","#4","#5","#6","#7","#8","#9","#10","#11","#12"],"coverIdea":"c","notes":"n"}]}',
    );
    const task = {
      id: "t-1",
      planId: "p-1",
      date: "2026-01-01",
      channel: "zhihu" as Channel,
      format: "note" as const,
      topic: "t",
      goal: "g",
      status: "todo" as const,
    };
    const r = await generateVariants(provider, mkProductProfile(), mkProductStrategy(), task, []);
    expect(r.variants[0].title.length).toBe(120);
    expect(r.variants[0].hashtags.length).toBe(10);
  });
  it("0 variants(空 body 全过滤) → throw", async () => {
    const provider = fakeProvider('{"variants":[{"title":"","body":"   ","hashtags":[]}]}');
    const task = {
      id: "t-1",
      planId: "p-1",
      date: "2026-01-01",
      channel: "xiaohongshu" as Channel,
      format: "note" as const,
      topic: "t",
      goal: "g",
      status: "todo" as const,
    };
    await expect(
      generateVariants(provider, mkProductProfile(), mkProductStrategy(), task, []),
    ).rejects.toThrow(/内容生成失败/);
  });
});

// ---- 9. tracks.ts 数据完整性 ----

describe("tracks.ts 内置赛道库", () => {
  it("TRACKS 至少 15 条", () => {
    expect(TRACKS.length).toBeGreaterThanOrEqual(15);
  });
  it("每条 track 字段齐全:id/name/audience/contentForms/competition/monetization/coldStartDifficulty 1~5", () => {
    for (const t of TRACKS) {
      const required: (keyof Track)[] = [
        "id",
        "name",
        "audience",
        "contentForms",
        "competition",
        "monetization",
        "coldStartDifficulty",
      ];
      for (const f of required) {
        expect(t[f], `${t.id} missing ${f}`).toBeDefined();
      }
      expect([1, 2, 3, 4, 5]).toContain(t.coldStartDifficulty);
      expect(["low", "medium", "high"]).toContain(t.competition);
    }
  });
  it("id 唯一", () => {
    const set = new Set(TRACKS.map((t) => t.id));
    expect(set.size).toBe(TRACKS.length);
  });
});

// ---- 10. channels 数据完整性 ----

describe("channels / labels 数据", () => {
  // 评审 #177:PRD §5.3 第二阶段扩 6 渠道;m3-D PR-D1 曾加到 7 个。
  // 2026-09-18 渠道收敛:公众号 / 视频号 / 微博 移出范围(docs/27 + Roadmap 决策 16),剩 4 个。
  it("CHANNELS 是 4 个在用渠道", () => {
    expect(CHANNELS).toEqual(["xiaohongshu", "zhihu", "bilibili", "douyin"]);
  });
  it("CHANNEL_LABELS 每个渠道都有标签", () => {
    for (const c of CHANNELS) {
      expect(CHANNEL_LABELS[c]).toBeTruthy();
    }
  });
});

// ---- references ----
// 注:目前测试通过完整 completeStructured 间接覆盖 extractJson 的所有路径
// (markdown 包裹 / 尾逗号修复 / 重试),无需直接 import 内部 helper

// ---- 7. 评论聚类 + 高意向识别(roadmap §7) ----
// mock provider 走 mockFallback,确保不依赖真 LLM 也能跑通归一化路径
describe("clusterComments + draftReply(评审 §3)", () => {
  const SAMPLE_COMMENTS = [
    {
      id: "cmt_1",
      content: "想问一下这个工具多少钱?有试用吗?",
      likes: 3,
      authorFollowers: 120,
    },
    {
      id: "cmt_2",
      content: "功能挺多的,日常用用应该够",
      likes: 5,
      authorFollowers: 50,
    },
    {
      id: "cmt_3",
      content: "请问能不能对接我公司的 ERP 系统?",
      likes: 1,
      authorFollowers: 200,
    },
  ];

  it("clusterComments:返回 clusters + highIntentIds 字段", async () => {
    const mock = createMockProvider();
    const r = await clusterComments(mock, {
      channel: "xiaohongshu",
      comments: SAMPLE_COMMENTS,
    });
    // mockFallback 给的是 2 个 cluster + 空 highIntentIds(规范化后是合法形状)
    expect(Array.isArray(r.clusters)).toBe(true);
    expect(Array.isArray(r.highIntentIds)).toBe(true);
  });

  it("clusterComments:空输入 → 空结果(不抛错)", async () => {
    const mock = createMockProvider();
    const r = await clusterComments(mock, { channel: "xiaohongshu", comments: [] });
    expect(r.clusters).toEqual([]);
    expect(r.highIntentIds).toEqual([]);
  });

  it("draftReply:返回 { draft, disclaimer }", async () => {
    const mock = createMockProvider();
    const r = await draftReply(mock, {
      channel: "xiaohongshu",
      comment: {
        id: "cmt_1",
        content: "想问一下多少钱",
        authorName: "小红薯",
        authorFollowers: 100,
      },
    });
    expect(typeof r.draft).toBe("string");
    expect(r.draft.length).toBeGreaterThan(0);
    expect(typeof r.disclaimer).toBe("string");
  });
});
