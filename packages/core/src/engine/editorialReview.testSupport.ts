import type { LLMRequest, LLMResponse } from "../providers/types";

/** 既有生成提示词测试使用透传审校；审校行为另用序列响应测试。 */
export function passthroughEditorialReview(request: LLMRequest): LLMResponse | undefined {
  if (!request.messages[0]?.content.startsWith("你是小红书文案审校编辑")) return undefined;
  const input = JSON.parse(request.messages[1]!.content) as {
    drafts: Array<{ id: string; title: string; body: string }>;
  };
  return { content: JSON.stringify({ reviews: input.drafts.map(v => ({ ...v, changes: [], remainingIssues: [] })) }),
    toolCalls: [], finishReason: "stop" };
}
