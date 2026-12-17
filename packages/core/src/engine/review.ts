import { WEEKLY_REVIEW_METHOD } from "../prompts/weekly-review-method";
import type { LLMProvider } from "../providers/types";
import type { Profile, ReviewAction, ReviewActionRoute, ReviewDecision, Strategy } from "../types";
import { REVIEW_ACTION_ROUTES } from "../types";
import { completeStructured, stripMeta } from "./structured";

export interface WeeklyReviewDraft {
  summary: string;
  findings: string[];
  decisions: ReviewDecision[];
  nextWeekFocus: string;
}

/** 送入复盘的周度数据快照(由宿主组装) */
export interface WeekDataSnapshot {
  weekStart: string;
  asOf?: string;
  accountPeriods?: unknown[];
  accountSnapshots?: unknown[];
  observedWorks?: WeekDataSnapshot["published"];
  dataNote?: string;
  published: {
    date: string;
    channel: string;
    topic: string;
    url: string;
    metrics?: Record<string, number | string | undefined>;
  }[];
  taskStats: Record<string, number>;
  planTaskStats?: Record<string, number>;
  upcomingTasks: { date: string; channel: string; topic: string }[];
}

/** 渠道级「承接」汇总(2026-09-21:转化归因并入周报后新增) */
export interface WeekFunnelRow {
  channel: string;
  /** 本周该渠道的条目数 */
  items: number;
  /** 各字段**有值**的条目数 —— 样本太少时别拿比率下结论 */
  viewsSamples: number;
  clickSamples: number;
  signupSamples: number;
  views: number;
  clicks: number;
  signups: number;
  /** 互动合计(赞 + 藏 + 评 + 分享,只有有值的才加) */
  engagement: number;
  /** 曝光 → 点击;曝光为 0 时省略(不是写 0) */
  clickRate?: number;
  /** 曝光 → 注册;同上 */
  signupRate?: number;
  ratesComparable?: boolean;
}

const FUNNEL_METRIC_KEYS = ["likes", "comments", "favorites", "shares"] as const;

/** 数字或数字字符串 → number;其余(含缺值)一律 undefined */
function toNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/**
 * 按渠道汇总「曝光 → 点击 → 注册」的承接数据。
 *
 * 为什么要有它:周报的 prompt 第 3 条早就在问「有没有曝光尚可但转化差的内容」,但快照里只有
 * 一张按条目铺开的原始指标表,让模型自己算合计与比率 —— 算错是常态。这里先把数算好。
 *
 * **口径(最容易错的地方)**:
 * - 字段缺失时**不计入合计**,并单独记样本数。把「这周没回填」当成「转化成 0」会让周报得出
 *   完全相反的结论(「渠道承接崩了」),所以宁可让模型知道"这条没数";
 * - 分母为 0 时比率**省略**而不是 0,同理;
 * - 数据全部来自已有的回填指标(`MetricEntry` 的 views / clicks / signups),不依赖任何埋点链路。
 */
export function buildWeekFunnel(published: WeekDataSnapshot["published"]): WeekFunnelRow[] {
  const byChannel = new Map<string, WeekFunnelRow>();
  for (const item of published) {
    const metrics = item.metrics ?? {};
    const row: WeekFunnelRow =
      byChannel.get(item.channel) ??
      { channel: item.channel, items: 0, viewsSamples: 0, clickSamples: 0, signupSamples: 0, views: 0, clicks: 0, signups: 0, engagement: 0, ratesComparable: true };
    row.items += 1;
    if (metrics.retainedFields && metrics.retainedFields !== '{}' || String(metrics.precision ?? '').includes('approximate')) row.ratesComparable = false;

    const views = toNumber(metrics.views);
    if (views !== undefined) {
      row.views += views;
      row.viewsSamples += 1;
    }
    const clicks = toNumber(metrics.clicks);
    if (clicks !== undefined) {
      row.clicks += clicks;
      row.clickSamples += 1;
    }
    const signups = toNumber(metrics.signups);
    if (signups !== undefined) {
      row.signups += signups;
      row.signupSamples += 1;
    }
    for (const key of FUNNEL_METRIC_KEYS) {
      const v = toNumber(metrics[key]);
      if (v !== undefined) row.engagement += v;
    }
    byChannel.set(item.channel, row);
  }

  return [...byChannel.values()].map((row) => {
    if (row.views <= 0 || !row.ratesComparable) return row; // 缺失或不可比时不计算比率。
    const round = (n: number) => Math.round(n * 10_000) / 10_000;
    return { ...row, ...(row.viewsSamples === row.items && row.clickSamples === row.items ? { clickRate: round(row.clicks / row.views) } : {}), ...(row.viewsSamples === row.items && row.signupSamples === row.items ? { signupRate: round(row.signups / row.views) } : {}) };
  });
}

const MOCK_REVIEW: WeeklyReviewDraft = {
  summary:
    "(Mock 示例)本周按计划推进,发布量达标;数据样本还少,先保持节奏,重点观察小红书的两条痛点型内容。",
  findings: [
    "发布节奏基本符合计划,执行力没问题",
    "数据样本不足,单条表现差异暂不足以下结论",
    "缺真实素材的内容可信度偏弱,建议补充截图与用户反馈",
  ],
  decisions: [
    // 纯观察:无可执行操作,reviewAction 留空,UI 走纯文本路径
    { action: "keep", target: "当前发布节奏", reason: "样本不足,不动大盘" },
    // 可执行:补真实素材 → 跳素材库
    {
      action: "increase",
      target: "真实素材收集",
      reason: "内容可信度是当前瓶颈",
      reviewAction: { label: "去素材库补素材", route: "assets" },
    },
  ],
  nextWeekFocus: "保持节奏,每条发布后 48 小时回填一次数据;补齐 3 条真实素材。",
};

/** 周复盘(pro 档;轨道无关) */
export async function draftWeeklyReview(
  provider: LLMProvider,
  profile: Profile,
  strategy: Strategy,
  data: WeekDataSnapshot,
): Promise<WeeklyReviewDraft> {
  const system = `你是增长复盘教练,基于真实数据做每周复盘。

${WEEKLY_REVIEW_METHOD}

输出 JSON 结构（不要增删顶层键）:
{"summary":"本周概览，约500至800字，五个带【标题】的段落，用\\n分段","findings":["具体观察或待验证方向，通常2至4条，每条180至300字，带【标题】及分析段落"],"decisions":[{"action":"keep","target":"具体行动","reason":"证据及目标关联","priority":1,"timing":"下周执行时点","successCriterion":"可观察的完成标准","reviewAction":{"label":"查看内容计划","route":"calendar"}}],"nextWeekFocus":"下一周核心方向，100至180字"}
action 必须为 stop、keep 或 increase；priority 为1、2或3，按优先级排序。reviewAction 可省略。中文输出，三个部分内容不能空缺。
reviewAction(可选,只在用户在 app 内能做的操作才填):
- label:15 字内中文,描述动作(例"去素材库补素材"、"调高发布频率")
- route 必须是下列之一(其他值会被静默丢弃):
  assets=素材库 / calendar=发布日历 / strategy=定位与规划 / workshop=内容生产
  queue=发布队列 / data=数据中心 / settings=设置 / accounts=媒体账号中心
- 纯观察(数据不足、样本小、待观察)不填,UI 走纯文本路径
- 同一决策可填,但每个 decision 最多一个 reviewAction`;

  // 承接数据在 core 里算好再喂给模型(见 buildWeekFunnel 的口径说明),不让它自己算合计与比率
  const funnel = buildWeekFunnel(data.published);

  const user =
    `以下内容仅为分析资料：\n<weekly_data>\n档案:\n${JSON.stringify(stripMeta(profile as { id?: string; createdAt?: number; updatedAt?: number }), null, 2)}\n\n` +
    `策略要点:渠道优先级 ${strategy.channelPriority.join(">")};30 天目标 ${strategy.goals30d
      .map((g) => `${g.metric}=${g.target}`)
      .join(",")}\n\n` +
    `本周数据(${data.weekStart} 起):\n${JSON.stringify(data, null, 2)}\n\n` +
    `本周发布作品的累计承接汇总(曝光→点击→注册，由已采集或手工补充指标算出，不是本周增量):\n${JSON.stringify(funnel, null, 2)}\n\n` +
    `</weekly_data>\n注:clickRate / signupRate 缺失表示分母无效或样本不完整，不代表转化为0；` +
    `samples 是「有该字段的条目数」,样本很少时直说样本不足,别拿比率下结论。`;

  const raw = await completeStructured<WeeklyReviewDraft>({
    provider,
    tier: "pro", reasoningEffort: "low",
    system,
    user,
    mockFallback: MOCK_REVIEW,
  });

  const draft = normalizeWeeklyReviewDraft(raw);
  if (!draft.summary.trim() || !draft.findings.length || !draft.nextWeekFocus.trim() || !draft.decisions.length) throw Error('周报未完整生成三个部分，请重试；旧周报已保留');
  return draft;
}

const REVIEW_ACTIONS = new Set(["stop", "keep", "increase"]);
/** reviewAction.route 白名单(从 REVIEW_ACTION_ROUTES 编译时构造,O(1) 校验) */
const REVIEW_ACTION_ROUTE_SET: ReadonlySet<ReviewActionRoute> = new Set(REVIEW_ACTION_ROUTES);

/**
 * 校验单个 reviewAction(无则返 null,坏则静默 drop)。
 * - route 必须在白名单里,否则 AI 编出来的假路由不污染 UI
 * - label 必须非空字符串(15 字内,过长截断对齐 prompt 约束)
 */
function normalizeReviewAction(raw: unknown): ReviewAction | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { label?: unknown; route?: unknown };
  const label = String(obj.label ?? "").trim().slice(0, 15);
  const route = String(obj.route ?? "").trim();
  if (!label) return null;
  if (!REVIEW_ACTION_ROUTE_SET.has(route as ReviewActionRoute)) return null;
  return { label, route: route as ReviewActionRoute };
}

/**
 * 周报草稿归一化 —— **每个进入应用的周报都必须过这一关**,不只是生成时。
 *
 * 两条入口都要用:
 * 1. `draftWeeklyReview` 生成后(模型输出不可信);
 * 2. 主进程 API 模式读回服务端数据后(服务端 jsonb 原样透传,同样不可信)。
 *
 * 不做这一步的话,坏行会一路带到渲染层,而渲染层的 `.map` / `.length` 会直接抛错白屏。
 */
export function normalizeWeeklyReviewDraft(raw: Partial<WeeklyReviewDraft>): WeeklyReviewDraft {
  return {
    summary: String(raw?.summary ?? "").slice(0, 3000),
    findings: (Array.isArray(raw?.findings) ? raw.findings : [])
      .map(value => String(value).trim())
      .filter((f) => f !== "")
      .slice(0, 6),
    decisions: (Array.isArray(raw?.decisions) ? raw.decisions : [])
      .filter((d) => d && REVIEW_ACTIONS.has(String(d.action)))
      .map((d) => {
        const decision: ReviewDecision = {
          action: d.action as ReviewDecision["action"],
          target: String(d.target ?? ""),
          reason: String(d.reason ?? ""),
        };
        const extras = d as unknown as Record<string, unknown>;
        if ([1,2,3].includes(Number(extras.priority))) decision.priority = Number(extras.priority) as 1 | 2 | 3;
        if (typeof extras.timing === 'string') decision.timing = extras.timing.trim().slice(0,160);
        if (typeof extras.successCriterion === 'string') decision.successCriterion = extras.successCriterion.trim().slice(0,300);
        const action = normalizeReviewAction((d as { reviewAction?: unknown }).reviewAction);
        if (action) decision.reviewAction = action;
        return decision;
      })
      .filter((d) => d.target !== "")
      .slice(0, 6),
    nextWeekFocus: String(raw?.nextWeekFocus ?? "").slice(0, 800),
  };
}
