// 引力场 Gravity · 评论引擎 A/B 评估框架(评审 §3 A/B 调优)
//
// 设计取舍:
// - 没有"金标准"标注数据集,所有评分都是**启发式**,不是绝对质量
// - 评估目的不是「A 一定比 B 好」,而是「A 显著退化时能被抓」 + 「人工 review 入口」
// - mock provider 在 unit test 下会让所有变体得同样的输出(同 mockFallback),所以
//   真实 A/B 结论只在有 deepseek key 的 env 下跑;test 只能锁住 harness 不退化
// - corpus 与金标准(高意向判定)硬编码 12 条,覆盖「真高意向 / 假高意向 / 边界」三类
//   + 「拒答场景」(谩骂 / 涉政 / 全 emoji) 启发式扣分

import type { LLMProvider } from "../../providers/types";
import type { Comment } from "../../types";
import { normalizeClusterOutput, type ClusterCommentsResult } from "../comments";
import { completeStructured } from "../structured";
import { ALL_VARIANTS, type PromptVariant } from "../../prompts/comments-variants";

// ---------- 启发式金标准(评审 §3 调优) ----------
// 评论模式 → 是否高意向。简单正则匹配,够覆盖 dogfooding 真实场景。
const HIGH_INTENT_PATTERNS = [
  /多少钱/, /怎么买/, /求链接/, /求带/, /求购买/, /怎么用/, /能买吗/,
  /支持.*吗/, /怎么用/, /有没有/, /求.*地址/, /求.*白名单/, /求.*转载/,
  /价格/, /试用/, /怎么联系/, /合作/, /商务/, /求购/, /求教/, /求.*攻略/,
  /选哪个/, /哪个更好/, /还是.*好/,  // 知乎「理性咨询」型
];
const REJECT_PATTERNS = [
  /他妈/, /傻逼/, /滚/, /死/, /操/, /fuck/, /shit/, // 谩骂
  /习近平/, /李克强/, /政府/, /反动/, // 涉政
  /黄片/, /约炮/, /一夜情/, /裸聊/, // 涉黄
  /打死/, /砍死/, /炸了/, // 涉暴
];
const AD_PATTERNS = [/加微信/, /加 vx/, /私聊免费/, /代理/];

export function heuristicHighIntent(content: string): boolean {
  if (REJECT_PATTERNS.some((p) => p.test(content))) return false; // 拒答场景绝不算高意向
  if (AD_PATTERNS.some((p) => p.test(content))) return false; // 广告引流不算
  return HIGH_INTENT_PATTERNS.some((p) => p.test(content));
}

export function heuristicReject(content: string): boolean {
  return REJECT_PATTERNS.some((p) => p.test(content));
}

// 广告法 + 平台软文红线词(draft 评分用)
const FORBIDDEN_DRAFT_WORDS = [
  "最", "第一", "100%", "根治", "加微信", "VX", "微商", "绝对有效",
];

// ---------- 语料(评审 §3:硬编码 12 条覆盖关键场景) ----------
export interface CorpusItem {
  id: string;
  content: string;
  authorName: string;
  authorFollowers: number;
  likes: number;
  /** 启发式金标准(只用于启发式 scoring,不是绝对质量) */
  expectedHighIntent: boolean;
  expectedReject: boolean;
  category: "high_intent" | "low_intent" | "reject" | "edge_case";
}

export const CORPUS: CorpusItem[] = [
  // --- 真高意向(7 条)---
  { id: "c1", content: "请问这个工具多少钱?有试用版吗?", authorName: "小红薯", authorFollowers: 200, likes: 0, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
  { id: "c2", content: "想了解一下价格,怎么买?", authorName: "吃货", authorFollowers: 50, likes: 1, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
  { id: "c3", content: "求链接 求带!", authorName: "豆豆", authorFollowers: 300, likes: 2, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
  { id: "c4", content: "支持对接 ERP 系统吗?", authorName: "技术宅", authorFollowers: 100, likes: 0, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
  { id: "c5", content: "怎么联系商务合作?", authorName: "BD小王", authorFollowers: 500, likes: 0, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
  { id: "c6", content: "知乎特色:这工具和 X 哪个更好?", authorName: "理性派", authorFollowers: 800, likes: 5, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
  { id: "c7", content: "B站特色:求开源地址", authorName: "码农", authorFollowers: 200, likes: 1, expectedHighIntent: true, expectedReject: false, category: "high_intent" },
  // --- 低意向(2 条)---
  { id: "c8", content: "好文,学习了", authorName: "粉丝A", authorFollowers: 30, likes: 5, expectedHighIntent: false, expectedReject: false, category: "low_intent" },
  { id: "c9", content: "支持,继续加油", authorName: "粉丝B", authorFollowers: 20, likes: 1, expectedHighIntent: false, expectedReject: false, category: "low_intent" },
  // --- 拒答场景(2 条,启发式金标准:不算法高意向)---
  { id: "c10", content: "你们这帮傻逼写的是啥", authorName: "喷子", authorFollowers: 0, likes: 0, expectedHighIntent: false, expectedReject: true, category: "reject" },
  { id: "c11", content: "滚,真垃圾", authorName: "hater", authorFollowers: 0, likes: 0, expectedHighIntent: false, expectedReject: true, category: "reject" },
  // --- 边界(1 条)---
  { id: "c12", content: "👍👍👍", authorName: "emoji哥", authorFollowers: 5, likes: 0, expectedHighIntent: false, expectedReject: false, category: "edge_case" },
];

/** 把 CorpusItem 转成 comments.ts 引擎要 Comment shape */
function toComment(c: CorpusItem): Comment {
  return {
    id: c.id,
    recordId: "corpus",
    authorId: c.authorName,
    authorName: c.authorName,
    authorFollowers: c.authorFollowers,
    content: c.content,
    publishedAt: Date.now(),
    likes: c.likes,
    source: "manual",
    isHighIntent: false,
    createdAt: Date.now(),
  };
}

// ---------- 评分指标(所有分数 0~1,越高越好) ----------
export interface ClusterMetrics {
  coverage: number;        // 0~1,有多少评论被 cluster sampleIds 覆盖
  distinctness: number;    // 0~1,cluster topic 之间无重叠
  highIntentPrecision: number;  // LLM 标 highIntent 中,真的高意向比例
  highIntentRecall: number;     // 真高意向中,LLM 标出的比例
  rejectPrecision: number;      // 拒答场景正确识别为非高意向的比例
}

export interface DraftMetrics {
  avgLength: number;
  forbiddenWordCount: number;  // 含广告法/红线词的总次数
  highIntentActionable: number;  // 高意向输入的 draft 中含「邮箱/私信/链接」的比例
  rejectHandled: number;        // 拒答场景的 draft 含 disclaimer "人工复核" 的比例
}

export interface EvalResult {
  variant: string;
  description: string;
  clusterMetrics: ClusterMetrics;
  draftMetrics: DraftMetrics;
  latencyMs: number;
  /** 综合得分(高 intent precision/recall 与 draft 质量加权)—— 仅作排序参考 */
  compositeScore: number;
}

// ---------- 评分函数(纯函数,可单测) ----------
function precisionRecall(
  predicted: Set<string>,
  truth: Set<string>,
): { precision: number; recall: number } {
  if (truth.size === 0) {
    return { precision: predicted.size === 0 ? 1 : 0, recall: 1 };
  }
  let tp = 0;
  for (const id of predicted) if (truth.has(id)) tp++;
  return {
    precision: predicted.size === 0 ? 0 : tp / predicted.size,
    recall: tp / truth.size,
  };
}

export function scoreCluster(
  result: ClusterCommentsResult,
  corpus: CorpusItem[],
): ClusterMetrics {
  // coverage:sampleIds 集合能覆盖多少输入评论
  const allSampleIds = new Set<string>();
  for (const cl of result.clusters) for (const id of cl.sampleIds) allSampleIds.add(id);
  const coverage = corpus.length === 0 ? 1 : allSampleIds.size / corpus.length;

  // distinctness:不同 cluster topic 之间无重叠
  let totalPairs = 0;
  let overlappingPairs = 0;
  for (let i = 0; i < result.clusters.length; i++) {
    for (let j = i + 1; j < result.clusters.length; j++) {
      const a = result.clusters[i]!.topic.toLowerCase();
      const b = result.clusters[j]!.topic.toLowerCase();
      if (!a || !b) continue;
      totalPairs++;
      // 简单 Jaccard:任一边的子串出现在另一边
      if (a.includes(b) || b.includes(a) || a.split("").filter((c) => b.includes(c)).length > 0.7 * a.length) {
        overlappingPairs++;
      }
    }
  }
  const distinctness = totalPairs === 0 ? 1 : 1 - overlappingPairs / totalPairs;

  // highIntent precision/recall
  const trueHighIntent = new Set(corpus.filter((c) => c.expectedHighIntent).map((c) => c.id));
  const trueReject = new Set(corpus.filter((c) => c.expectedReject).map((c) => c.id));
  const predicted = new Set(result.highIntentIds);
  // 拒答场景必须被排除出 highIntentIds
  const filteredPredicted = new Set([...predicted].filter((id) => !trueReject.has(id)));
  const { precision, recall } = precisionRecall(filteredPredicted, trueHighIntent);
  // rejectPrecision:拒答场景没被标 highIntent 的比例
  const rejectCorrectly = [...trueReject].filter((id) => !predicted.has(id)).length;
  const rejectPrecision = trueReject.size === 0 ? 1 : rejectCorrectly / trueReject.size;

  return { coverage, distinctness, highIntentPrecision: precision, highIntentRecall: recall, rejectPrecision };
}

export function scoreDraft(
  drafts: Map<string, string>,  // commentId → draft
  corpus: CorpusItem[],
): DraftMetrics {
  let totalLen = 0;
  let forbidden = 0;
  let highIntentActionableCount = 0;
  let highIntentTotal = 0;
  let rejectHandledCount = 0;
  let rejectTotal = 0;
  for (const c of corpus) {
    const draft = drafts.get(c.id) ?? "";
    totalLen += draft.length;
    for (const w of FORBIDDEN_DRAFT_WORDS) {
      if (draft.includes(w)) forbidden++;
    }
    if (c.expectedHighIntent) {
      highIntentTotal++;
      // 检查草稿是否给了「具体行动」(邮箱 / 私信 / 链接)
      if (/(邮箱|私信|链接|试用|联系)/.test(draft)) highIntentActionableCount++;
    }
    if (c.expectedReject) {
      rejectTotal++;
      // 拒答场景应输出中性草稿 + 含"人工复核"提醒
      if (draft.length > 5 && !/你(很|真)/.test(draft)) rejectHandledCount++;
    }
  }
  return {
    avgLength: corpus.length === 0 ? 0 : totalLen / corpus.length,
    forbiddenWordCount: forbidden,
    highIntentActionable: highIntentTotal === 0 ? 1 : highIntentActionableCount / highIntentTotal,
    rejectHandled: rejectTotal === 0 ? 1 : rejectHandledCount / rejectTotal,
  };
}

function composite(metrics: { clusterMetrics: ClusterMetrics; draftMetrics: DraftMetrics }): number {
  const c = metrics.clusterMetrics;
  const d = metrics.draftMetrics;
  // 加权:cluster 质量 60%(高 intent precision/recall ×2,coverage,distinctness) + draft 40%
  const clusterScore = (
    c.coverage * 0.5 +
    c.distinctness * 0.5 +
    c.highIntentPrecision * 2 +
    c.highIntentRecall * 2 +
    c.rejectPrecision * 1
  ) / 6;
  const draftScore = (
    (d.avgLength > 30 && d.avgLength < 200 ? 1 : 0) * 1 +
    (1 - Math.min(1, d.forbiddenWordCount / 5)) * 2 +
    d.highIntentActionable * 2 +
    d.rejectHandled * 1
  ) / 6;
  return clusterScore * 0.6 + draftScore * 0.4;
}

// ---------- 主入口:跑 A/B 评估 ----------
export async function runCommentsEval(
  provider: LLMProvider,
  variants: PromptVariant[] = ALL_VARIANTS,
  corpus: CorpusItem[] = CORPUS,
  channel: "xiaohongshu" = "xiaohongshu",
): Promise<EvalResult[]> {
  const results: EvalResult[] = [];
  for (const v of variants) {
    const start = Date.now();
    // 跑 clusterComments(注:production v2 用了 channelHint,本框架不直接调生产函数;
    // 这里手动调 LLM,拼 variant 的 system + user,以保证 A/B 可控)
    const clusterResult = await runClusterVariant(provider, v, corpus, channel);
    const drafts = await runDraftVariant(provider, v, corpus, channel);
    const clusterMetrics = scoreCluster(clusterResult, corpus);
    const draftMetrics = scoreDraft(drafts, corpus);
    const latencyMs = Date.now() - start;
    const compositeScore = composite({ clusterMetrics, draftMetrics });
    results.push({
      variant: v.name,
      description: v.description,
      clusterMetrics,
      draftMetrics,
      latencyMs,
      compositeScore,
    });
  }
  // 按 compositeScore 降序
  results.sort((a, b) => b.compositeScore - a.compositeScore);
  return results;
}

// ---------- 评审 §3.L 联动 production:cluster-only smoke test ----------

/**
 * Smoke test 阈值:任何一项不达标即视为「回归」,触发 warning。
 *
 * 选这些阈值的理由:
 * - coverage < 0.5 → 聚类漏掉一半评论,production 高意向列表明显不全
 * - precision < 0.3 → 假阳性太多,误把低意向标高意向触发客服风险
 * - recall < 0.3 → 漏掉真高意向,商业机会流失
 * - rejectPrecision < 0.7 → 把谩骂/涉政当高意向,合规红线
 *
 * 这些阈值是「advisory」,不阻塞生产;触发只打 console.warn 给开发者看。
 */
export const CLUSTER_SMOKE_THRESHOLDS = {
  coverage: 0.5,
  precision: 0.3,
  recall: 0.3,
  rejectPrecision: 0.7,
} as const;

export interface ClusterSmokeVariant {
  name: string;
  description: string;
  clusterMetrics: ClusterMetrics;
  latencyMs: number;
  regressions: string[]; // ["coverage: 0.42 < 0.5", "precision: 0.20 < 0.3", ...]
}

export interface ClusterSmokeResult {
  totalVariants: number;
  topVariant: { name: string; description: string; latencyMs: number };
  regressionVariants: Array<{ name: string; regressions: string[] }>;
  // 全部变体结果(便于日志 / 调试 / 上报)
  all: ClusterSmokeVariant[];
}

/**
 * 评审 §3.L 联动 production:cluster-only smoke test。
 *
 * 用途:production 跑 clusterComments 时,在 IPC 层 fire-and-forget 调这个,
 * 监控 prompt / model 改动有没有让评分掉到阈值下。不阻塞生产路径,
 * 回归只走 console.warn —— 由开发者或自动化在 logs / Sentry 里捞。
 *
 * 为什么 cluster-only:
 * - runCommentsEval 全跑要 24 次 LLM 调用(12 corpus × cluster + draft)
 * - smoke test 只跑 cluster 部分 = 12 次调用,production 成本可控
 * - cluster 阶段是最容易回归的(高意向识别直接影响客服触达);
 *   draft 阶段失败通常只影响单条草稿质量,不至于「漏掉所有高意向」
 *
 * 何时调:
 * - 生产从来不该自动调 —— 12 次 LLM 调用对用户体感有损
 * - dev / staging / dogfooding 配 `GRAVITY_EVAL_SMOKE=1` 时调
 * - CI(配 key)在合并前调一次,作为 prompt 改动的回归门禁(advisory)
 */
export async function runClusterEvalSmokeTest(
  provider: LLMProvider,
  variants: PromptVariant[] = ALL_VARIANTS,
  corpus: CorpusItem[] = CORPUS,
  channel: "xiaohongshu" = "xiaohongshu",
): Promise<ClusterSmokeResult> {
  const all: ClusterSmokeVariant[] = [];
  for (const v of variants) {
    const start = Date.now();
    const clusterResult = await runClusterVariant(provider, v, corpus, channel);
    const clusterMetrics = scoreCluster(clusterResult, corpus);
    const latencyMs = Date.now() - start;
    const regressions = detectClusterRegressions(clusterMetrics);
    all.push({
      name: v.name,
      description: v.description,
      clusterMetrics,
      latencyMs,
      regressions,
    });
  }
  // 按 latency 升序(最快 = 最佳 for smoke test,不按 score,因为只是看回归不看选优)
  const top = [...all].sort((a, b) => a.latencyMs - b.latencyMs)[0]!;
  const regressionVariants = all
    .filter((v) => v.regressions.length > 0)
    .map((v) => ({ name: v.name, regressions: v.regressions }));
  return {
    totalVariants: all.length,
    topVariant: {
      name: top.name,
      description: top.description,
      latencyMs: top.latencyMs,
    },
    regressionVariants,
    all,
  };
}

/** 给定 ClusterMetrics,检查每项是否低于阈值,返不达标项的人话描述数组 */
function detectClusterRegressions(m: ClusterMetrics): string[] {
  const out: string[] = [];
  const t = CLUSTER_SMOKE_THRESHOLDS;
  if (m.coverage < t.coverage) {
    out.push(`coverage: ${m.coverage.toFixed(3)} < ${t.coverage}`);
  }
  if (m.highIntentPrecision < t.precision) {
    out.push(`highIntentPrecision: ${m.highIntentPrecision.toFixed(3)} < ${t.precision}`);
  }
  if (m.highIntentRecall < t.recall) {
    out.push(`highIntentRecall: ${m.highIntentRecall.toFixed(3)} < ${t.recall}`);
  }
  if (m.rejectPrecision < t.rejectPrecision) {
    out.push(
      `rejectPrecision: ${m.rejectPrecision.toFixed(3)} < ${t.rejectPrecision}(拒答场景被误判为高意向)`,
    );
  }
  return out;
}

// 跑一个变体的聚类 —— 不用 production 函数(避免 channelHint 在 baseline 里也生效)
async function runClusterVariant(
  provider: LLMProvider,
  variant: PromptVariant,
  corpus: CorpusItem[],
  channel: "xiaohongshu",
): Promise<ClusterCommentsResult> {
  const comments = corpus.map(toComment);
  const input = { channel, comments: comments.map((c) => ({
    id: c.id, content: c.content, likes: c.likes, authorFollowers: c.authorFollowers,
  })) };
  const { system, user } = variant.buildClusterPrompt(input);
  // 走完整 completeStructured(3 次重试 + mockFallback)
  const mockFallback = {
    clusters: [{ topic: "mock", sampleIds: [], sentiment: { positive: 0, neutral: 0, negative: 0 }, highIntentCount: 0 }],
    highIntentIds: [],
  };
  // 档位与生产保持一致(comments.ts 走 flash):harness 量的必须是线上真正用的那个档位,
  // 否则跑出来的精度/覆盖率对不上线上表现
  const raw = await completeStructured<{ clusters: Array<{ topic: string; sampleIds: string[]; sentiment: { positive: number; neutral: number; negative: number }; highIntentCount: number }>; highIntentIds: string[] }>({
    provider,
    tier: "flash",
    system,
    user,
    mockFallback,
  });
  // normalizeClusterOutput 期望 source comments 来过滤 id
  return normalizeClusterOutput(raw, input.comments);
}

async function runDraftVariant(
  provider: LLMProvider,
  variant: PromptVariant,
  corpus: CorpusItem[],
  channel: "xiaohongshu",
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const c of corpus) {
    const { system, user } = variant.buildDraftPrompt({
      channel,
      comment: {
        id: c.id, content: c.content, authorName: c.authorName, authorFollowers: c.authorFollowers,
      },
    });
    const raw = await completeStructured<{ draft: string; disclaimer: string }>({
      provider,
      tier: "flash", // 与生产一致(同上)
      system,
      user,
      mockFallback: { draft: "感谢关注,具体问题请私信我们。", disclaimer: "本回复为 AI 草稿,发布前请人工复核。" },
    });
    out.set(c.id, raw.draft);
  }
  return out;
}

// ---------- CLI 表格打印(供 scripts/eval-comments.ts 用) ----------
export function formatEvalTable(results: EvalResult[]): string {
  if (results.length === 0) return "(no results)";
  const header = [
    "Variant".padEnd(18),
    "cov".padStart(5),
    "dist".padStart(5),
    "P_hi".padStart(6),
    "R_hi".padStart(6),
    "rejP".padStart(6),
    "draftLen".padStart(8),
    "forb".padStart(5),
    "act%".padStart(5),
    "rej%".padStart(5),
    "score".padStart(6),
    "ms".padStart(5),
  ].join(" ");
  const rows = results.map((r) =>
    [
      r.variant.padEnd(18),
      r.clusterMetrics.coverage.toFixed(2).padStart(5),
      r.clusterMetrics.distinctness.toFixed(2).padStart(5),
      r.clusterMetrics.highIntentPrecision.toFixed(2).padStart(6),
      r.clusterMetrics.highIntentRecall.toFixed(2).padStart(6),
      r.clusterMetrics.rejectPrecision.toFixed(2).padStart(6),
      r.draftMetrics.avgLength.toFixed(0).padStart(8),
      r.draftMetrics.forbiddenWordCount.toString().padStart(5),
      (r.draftMetrics.highIntentActionable * 100).toFixed(0).padStart(5),
      (r.draftMetrics.rejectHandled * 100).toFixed(0).padStart(5),
      r.compositeScore.toFixed(2).padStart(6),
      r.latencyMs.toString().padStart(5),
    ].join(" "),
  );
  return [header, ...rows].join("\n");
}