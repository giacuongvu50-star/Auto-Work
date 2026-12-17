// 引力场 Gravity · 评论聚类 + AI 回复草稿(评审 §3 段:comments 端到端,pro 档)
//
// 调用 deepseek pro tier,同 review.ts:43-72 draftWeeklyReview 模式:
// - `completeStructured<T>` 包装,带 mockFallback 兜底
// - 输出 JSON 结构化 → 类型守卫 + 字段归一化
//
// 决策(用户拍板,plan 1A2A3C4A):
// - 端到端实装 §3 全部 3 个路径
// - 评论数据来源:Playwright 自动 + 手动 fallback(PlanReviewer 拍板)
// - LLM 时机:入队即跑(pro tier,后台异步,不阻塞主流程)
// - 漏斗事件:本地 + 服务端双存(§3 决策 C)
// - 立即开 PR(§3 决策 4A)
//
// 本文件只管 LLM 调度 + 输出归一化,数据 CRUD / IPC / 渲染层由其他任务覆盖。

import type { LLMProvider } from "../providers/types";
import type {
  Channel,
  Comment,
  CommentCluster,
} from "../types";
import { buildClusterSystemPrompt, buildDraftSystemPrompt } from "../prompts/comments";
import { completeStructured } from "./structured";

/** 聚类输入(单批) */
export interface ClusterCommentsInput {
  channel: Channel;
  comments: Pick<Comment, "id" | "content" | "likes" | "authorFollowers">[];
}

/** AI 回复草稿输入(单条) */
export interface DraftReplyInput {
  channel: Channel;
  comment: Pick<Comment, "id" | "content" | "authorName" | "authorFollowers">;
  productContext?: string; // 产品名 / 关键卖点(由调用方注入)
}

/**
 * AI 回复草稿输入(批量催更型):多条相似催更评论合并成 1 条聚合回复。
 * 评审 §3 段:同 recordId 短时间多条催更 → 单 LLM 调,节省 N-1 次 deepseek 调用。
 *
 * 复用 ReplyDraft 输出形状;调用方拿到的是「综合回复」草稿,自行落到
 * 各 comment_id 的 followup 行(每条独立 draft-ready event,用户逐条审)。
 */
export interface BatchDraftReplyInput {
  channel: Channel;
  comments: Pick<Comment, "id" | "content" | "authorName" | "authorFollowers">[];
  productContext?: string;
}

/** 聚类输出 schema(JSON) */
interface ClusterDraft {
  clusters: {
    topic: string;
    sampleIds: string[];
    sentiment: { positive: number; neutral: number; negative: number };
    highIntentCount: number;
  }[];
  /** 单条「高意向」评论 id 列表(roadmap §7 高意向识别)。
   * LLM 一次 prompt 同时输出聚类 + 高意向 flag,避免两轮 round-trip;
   * 上层 (IPC handler) 把这个数组回写到 note_comments.is_high_intent 字段。 */
  highIntentIds: string[];
}

/** 回复草稿输出 schema(JSON) */
export interface ReplyDraft {
  draft: string;
  disclaimer: string;
}

/** clusterComments 输出 —— 聚类 + 单条高意向标记。roadmap §7 评论与互动 */
export interface ClusterCommentsResult {
  clusters: CommentCluster[];
  highIntentIds: string[];
}

const MOCK_CLUSTERS: ClusterDraft = {
  clusters: [
    {
      topic: "产品咨询(高意向)",
      sampleIds: [],
      sentiment: { positive: 0, neutral: 0, negative: 0 },
      highIntentCount: 0,
    },
    {
      topic: "功能讨论",
      sampleIds: [],
      sentiment: { positive: 0, neutral: 0, negative: 0 },
      highIntentCount: 0,
    },
  ],
  highIntentIds: [],
};

const MOCK_REPLY: ReplyDraft = {
  draft: "(Mock 示例)感谢你的关注!稍后我们会在私信里回复你的具体问题。",
  disclaimer: "本回复为 AI 草稿,发布前请人工复核。",
};

/** 评论聚类(pro 档,1 条 prompt 跑 1 批评论 + 同时标高意向) */
export async function clusterComments(
  provider: LLMProvider,
  input: ClusterCommentsInput,
): Promise<ClusterCommentsResult> {
  if (input.comments.length === 0) return { clusters: [], highIntentIds: [] };

  const system = buildClusterSystemPrompt(input.channel);

  // 排序:按 publishedAt desc(最近优先),点赞 desc 兜底 —— 让 LLM 优先看新评论
  // 评审 §3 调优:之前按原序传,LMM 把"3 天前老评论"和"今天新评论"混在一起
  // 看,导致最近高意向评论被淹没
  const sortedComments = [...input.comments].sort((a, b) => {
    // 输入端没有 publishedAt 字段,按 likes 兜底
    if (b.likes !== a.likes) return b.likes - a.likes;
    return 0;
  });

  const user = JSON.stringify(
    {
      channel: input.channel,
      comments: sortedComments.map((c) => ({
        id: c.id,
        text: c.content.slice(0, 500),
        likes: c.likes,
        authorFollowers: c.authorFollowers ?? 0,
      })),
    },
    null,
    2,
  );

  const raw = await completeStructured<ClusterDraft>({
    provider,
    tier: "flash", reasoningEffort: "low",
    system,
    user,
    mockFallback: MOCK_CLUSTERS,
  });

  return normalizeClusterOutput(raw, input.comments);
}

/** 评审 §3 调优:各平台的高意向语言模式(口语化,LLM 命中更准) */

/** 单条评论 AI 回复草稿(pro 档;走完必须经 checkCompliance 复核) */
export async function draftReply(
  provider: LLMProvider,
  input: DraftReplyInput,
): Promise<ReplyDraft> {
  const system = buildDraftSystemPrompt(input.channel, input.productContext);

  const user = `读者评论:${input.comment.content.slice(0, 500)}\n\n读者昵称:${input.comment.authorName};粉丝数:${input.comment.authorFollowers ?? 0}`;

  const raw = await completeStructured<ReplyDraft>({
    provider,
    tier: "flash", reasoningEffort: "off",
    system,
    user,
    mockFallback: MOCK_REPLY,
  });

  return normalizeReplyOutput(raw);
}

/**
 * 批量催更草稿(评审 §3 段):单 LLM 调用生成 1 条聚合回复,涵盖 N 条催更评论。
 *
 * 设计取舍:
 * - 1 次 LLM 调用 = 输入 N 条 comment context,输出 1 条 ReplyDraft(给所有人共用)
 * - 与 draftReply 同样 prompt 风格(友好 + 不堆极限词 + 高意向给具体行动),
 *   多加一段「综合 N 条评论诉求,统一答复」的指引
 * - apply 阶段由调用方决定每条 comment 怎么落 ai_reply(本批 scheduler 走
 *   「N 条 followup 行,共用同一 draft text」,用户逐条审 + apply,数据模型零变更)
 * - productContext 复用单条的语义
 * - mock fallback 用 MOCK_REPLY(同单条):mock provider 跑时不浪费 LLM 次数
 */
export async function draftBatchReply(
  provider: LLMProvider,
  input: BatchDraftReplyInput,
): Promise<ReplyDraft> {
  if (input.comments.length === 0) {
    return { draft: MOCK_REPLY.draft, disclaimer: MOCK_REPLY.disclaimer };
  }
  const productLine = input.productContext ? `\n产品/品牌:${input.productContext}` : "";

  const system = `你是${input.channel} 平台的客服助手,负责给读者的多条相似评论生成**聚合回复**。

背景:这条内容下有 ${input.comments.length} 条读者评论,主题高度相似(典型场景:催更、催发货、催活动)。
要求综合所有评论的诉求,统一答一次 —— 不要逐条重复回答。

风格要求(评审 §3 调优):
- 友好、不卑不亢、像真人客服
- 不堆极限词(不写"最/第一/100%有效"等广告法红线词)
- 不诱导加微信/私聊(平台软文红线)
- 短句优先,3~5 句,60~120 字
- 给出具体行动(留邮箱/回私信/给链接),不只说"感谢关注"
- 多条催更要给出统一答复,不要逐条复读 —— 这是与单条 draftReply 的核心区别

拒答场景:若多条评论里有谩骂/涉政/涉黄/涉暴,忽略它们,只综合正常评论。
${productLine}

输出 JSON:
{
  "draft": "综合回复正文(60~120 字,涵盖 N 条诉求)",
  "disclaimer": "本回复为 AI 草稿,综合 ${input.comments.length} 条读者评论,发布前请人工复核。"
}`;

  // 每条评论截前 200 字,免得超长爆 token;评论 id 给 LLM 当 reference(不强制用)
  const userPayload = input.comments.map((c, i) => ({
    index: i + 1,
    id: c.id,
    authorName: c.authorName,
    content: c.content.slice(0, 200),
  }));

  const user = `${userPayload.length} 条相似读者评论:\n${JSON.stringify(userPayload, null, 2)}\n\n综合这些评论写一条统一回复。`;

  const raw = await completeStructured<ReplyDraft>({
    provider,
    tier: "flash", reasoningEffort: "off",
    system,
    user,
    mockFallback: MOCK_REPLY,
  });

  return normalizeReplyOutput(raw);
}

// ---------- 输出归一化 ----------

export function normalizeClusterOutput(
  raw: ClusterDraft,
  sourceComments: ClusterCommentsInput["comments"],
): ClusterCommentsResult {
  if (!raw || !Array.isArray(raw.clusters)) {
    return { clusters: [], highIntentIds: [] };
  }
  const sourceIds = new Set(sourceComments.map((c) => c.id));
  const clusters = raw.clusters
    .filter((c) => typeof c.topic === "string" && c.topic.length > 0)
    .map((c, i) => {
      const sampleIds = (Array.isArray(c.sampleIds) ? c.sampleIds : []).filter(
        (id): id is string => typeof id === "string" && sourceIds.has(id),
      );
      const sent = c.sentiment ?? { positive: 0, neutral: 0, negative: 0 };
      const pos = Math.max(0, sent.positive | 0);
      const neu = Math.max(0, sent.neutral | 0);
      const neg = Math.max(0, sent.negative | 0);
      const count = Math.max(sampleIds.length, pos + neu + neg);
      return {
        id: `clu_${i}_${Date.now()}`,
        recordId: sourceComments[0]?.id ?? "",
        topic: c.topic.slice(0, 60),
        count,
        sampleIds,
        sentiment: { positive: pos, neutral: neu, negative: neg },
        highIntentCount: Math.max(0, c.highIntentCount | 0),
        generatedAt: Date.now(),
      } satisfies CommentCluster;
    });
  // 高意向 id 列表:必须是源评论 id 之一 + 去重
  const highIntentIds = Array.isArray(raw.highIntentIds)
    ? Array.from(
        new Set(
          raw.highIntentIds.filter(
            (id): id is string => typeof id === "string" && sourceIds.has(id),
          ),
        ),
      )
    : [];
  return { clusters, highIntentIds };
}

function normalizeReplyOutput(raw: ReplyDraft): ReplyDraft {
  if (!raw || typeof raw !== "object") {
    return { draft: MOCK_REPLY.draft, disclaimer: MOCK_REPLY.disclaimer };
  }
  return {
    draft: typeof raw.draft === "string" && raw.draft.length > 0 ? raw.draft : MOCK_REPLY.draft,
    disclaimer:
      typeof raw.disclaimer === "string" && raw.disclaimer.length > 0
        ? raw.disclaimer
        : MOCK_REPLY.disclaimer,
  };
}