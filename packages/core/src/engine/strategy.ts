import { PRODUCT_STRATEGY_FRAMEWORK } from "../prompts/frameworks";
import type { LLMProvider } from "../providers/types";
import type { CadenceItem, Channel, DiagnosisIssue, Goal30d, ProductProfile } from "../types";
import { channelListForPrompt, sanitizeCadence, sanitizeChannels } from "../types";
import { formatCommentInsight, type CommentInsight } from "./comment-insight";
import { MOCK_PRODUCT_STRATEGY } from "./mocks";
import { completeStructured, stripMeta } from "./structured";

export interface ProductStrategyDraft {
  positioning: string;
  personas: string[];
  sellingPoints: string[];
  channelPriority: Channel[];
  goals30d: Goal30d[];
  topicDirections: string[];
  cadence: CadenceItem[];
}

/**
 * A 线 · 推广策略卡(pro 档)。
 *
 * `commentInsight` 是可选的评论区洞察(docs/28 §3 的「出口」):给了就一并塞进
 * 用户消息,让选题方向回应读者真在问的事;不给(没有评论的档案)则与从前一字不差
 * —— 这也是 buildCommentInsight 在没有评论时返 null 的原因,调用方据此天然跳过。
 */
export async function draftProductStrategy(
  provider: LLMProvider,
  profile: ProductProfile,
  diagnosis?: { readiness: string; summary: string; issues: DiagnosisIssue[] },
  signal?: AbortSignal,
  commentInsight?: CommentInsight,
  conversation?: string,
): Promise<ProductStrategyDraft> {
  const system = `你是独立开发者的增长顾问,产出可修改、可执行的推广策略卡。

${PRODUCT_STRATEGY_FRAMEWORK}

可用渠道仅限:${channelListForPrompt()}。

输出 JSON 结构:
{"positioning":"一句话定位(用户视角)","personas":["画像描述"],"sellingPoints":["卖点"],"channelPriority":["渠道英文 id,按优先级"],"goals30d":[{"metric":"指标","target":"目标值"}],"topicDirections":["选题方向(标注类型:场景痛点/搜索问题/开发故事/教程)"],"cadence":[{"channel":"渠道英文 id","perWeek":每周条数}]}`;

  const user =
    `产品档案:\n${JSON.stringify(stripMeta(profile), null, 2)}` +
    (diagnosis
      ? `\n\n最近一次诊断(策略需绕开或正视这些问题):\n就绪度:${diagnosis.readiness}\n${diagnosis.summary}\n问题:\n${diagnosis.issues.map((i) => `- [${i.area}/${i.severity}] ${i.detail}`).join("\n")}`
      : "\n\n(尚未诊断)") +
    (commentInsight ? `\n\n${formatCommentInsight(commentInsight)}` : "") +
    (conversation ? `\n\n工作台对话记录（以用户明确提出或认可的策略为准，保留具体方向、渠道和节奏；未确定的内容才根据档案补充，不要把助手的猜测当作用户确认）：\n${conversation}` : "");

  const raw = await completeStructured<ProductStrategyDraft>({
    provider,
    tier: "pro",
    system,
    user,
    mockFallback: MOCK_PRODUCT_STRATEGY,
    signal,
  });

  return {
    positioning: String(raw.positioning ?? "").slice(0, 200),
    personas: Array.isArray(raw.personas) ? raw.personas.map(String).slice(0, 3) : [],
    sellingPoints: Array.isArray(raw.sellingPoints) ? raw.sellingPoints.map(String).slice(0, 4) : [],
    channelPriority: sanitizeChannels(raw.channelPriority),
    goals30d: Array.isArray(raw.goals30d)
      ? raw.goals30d.map((g) => ({ metric: String(g.metric ?? ""), target: String(g.target ?? "") })).slice(0, 5)
      : [],
    topicDirections: Array.isArray(raw.topicDirections) ? raw.topicDirections.map(String).slice(0, 8) : [],
    cadence: sanitizeCadence(raw.cadence),
  };
}
