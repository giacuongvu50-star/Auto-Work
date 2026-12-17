import type { LLMProvider, LLMRequest, LLMUsage, ReasoningEffort } from "./types";

/** Product policy: same model, explicit effort. No extra classifier LLM call. */
export function chatReasoningEffort(text: string): ReasoningEffort {
  // Negated requests and quoted examples must not accidentally select high effort.
  text = text.replace(/```[\s\S]*?```|“[^”]*”|「[^」]*」/g, "").replace(/(?:不要|不用|无需|别)(?:再|进行)?(?:深入|深度|全面|详细分析|系统性)/g, "");
  if (/深入|深度|全面|系统性|详细分析|多步骤|权衡|根因|商业模式|长期策略/.test(text)) return "high";
  if (/分析|比较|对比|规划|计划|选题|策略|定位|诊断|复盘|推荐|评估/.test(text)) return "low";
  return "off";
}

export function reasoningParameters(req: Pick<LLMRequest, "tier" | "reasoningEffort">) {
  const effort = req.reasoningEffort ?? (req.tier === "pro" ? "high" : "low");
  return effort === "off"
    ? { thinking: { type: "disabled" as const } }
    : { thinking: { type: "enabled" as const }, reasoning_effort: effort };
}

export interface ApiUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  prompt_cache_hit_tokens?: number;
  completion_tokens_details?: { reasoning_tokens?: number };
}
export function readLLMUsage(raw?: ApiUsage): LLMUsage | undefined {
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (!raw || !valid(raw.prompt_tokens) || !valid(raw.completion_tokens)) return undefined;
  return {
    prompt: raw.prompt_tokens, completion: raw.completion_tokens,
    total: valid(raw.total_tokens) ? raw.total_tokens : raw.prompt_tokens + raw.completion_tokens,
    ...(valid(raw.completion_tokens_details?.reasoning_tokens) ? { reasoning: raw.completion_tokens_details.reasoning_tokens } : {}),
    ...(valid(raw.prompt_cache_hit_tokens) ? { cachedPrompt: raw.prompt_cache_hit_tokens } : {}),
  };
}

export class LLMBudgetExceededError extends Error {
  constructor() {
    super("本次任务已达到自动处理预算，已停止继续调用。已完成的内容会保留，请缩小范围后继续。");
    this.name = "LLMBudgetExceededError";
  }
}

/** One scope is shared with tool engines. Reservations happen before await, so concurrent
 * calls cannot overspend the local budget. Missing usage/errors retain the reservation.
 * Byte estimates are conservative guards, NOT billing token measurements. */
export function withLLMBudget(provider: LLMProvider, limits = { total: 160_000, output: 32_768, calls: 12 }): LLMProvider {
  let remaining = limits.total;
  let outputRemaining = limits.output;
  let calls = 0;
  return {
    name: provider.name,
    contextBudgetTokens: provider.contextBudgetTokens,
    async complete(req) {
      req.signal?.throwIfAborted();
      const input = new TextEncoder().encode(JSON.stringify({ messages: req.messages, tools: req.tools })).length + req.messages.length * 32 + 256;
      const requested = Number.isFinite(req.maxTokens) ? Math.max(1, Math.floor(req.maxTokens!)) : 4096;
      const maxTokens = Math.min(requested, outputRemaining, remaining - input);
      if (calls >= limits.calls || maxTokens < Math.min(requested, 512)) throw new LLMBudgetExceededError();
      calls++;
      remaining -= input + maxTokens;
      outputRemaining -= maxTokens;
      const result = await provider.complete({ ...req, maxTokens });
      if (result.usage) {
        remaining += input + maxTokens - result.usage.total;
        outputRemaining += maxTokens - result.usage.completion;
      }
      console.info("[gravity:llm-budget]", JSON.stringify({ call: calls, effort: req.reasoningEffort ?? (req.tier === "pro" ? "high" : "low"),
        maxTokens, remaining, outputRemaining, usage: result.usage ?? null }));
      return result;
    },
  };
}
