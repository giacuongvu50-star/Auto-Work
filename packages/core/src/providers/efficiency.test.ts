import { describe, expect, it, vi } from "vitest";
import { chatReasoningEffort, reasoningParameters, withLLMBudget, LLMBudgetExceededError } from "./efficiency";
import { createDeepSeekProvider } from "./deepseek";
import { createProxyProvider } from "./proxy";
import type { LLMProvider, LLMRequest } from "./types";

const base: LLMRequest = { tier: "flash", messages: [{ role: "user", content: "你好" }] };
const completion = { choices: [{ message: { content: "完成" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30, prompt_cache_hit_tokens: 8, completion_tokens_details: { reasoning_tokens: 12 } } };

it.each([["你好", "off"], ["把标题改短一点", "off"], ["帮我规划下周选题", "low"], ["深入分析两个方案的取舍", "high"]])("routes %s to %s without a classifier request", (text, expected) => {
  expect(chatReasoningEffort(text)).toBe(expected);
});

describe("actual HTTP controls and usage", () => {
  it.each(["off", "low", "high"] as const)("direct and proxy both send %s and retain reasoning usage", async reasoningEffort => {
    for (const mode of ["direct", "proxy"] as const) {
      const fetchImpl = vi.fn(async () => mode === "direct" ? Response.json(completion) : new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "完成" }, finish_reason: "length" }], usage: completion.usage })}\n\ndata: [DONE]\n\n`));
      const deps = { getApiKey: async () => "test", getApiBaseUrl: () => "http://localhost", getSessionToken: () => "test", fetchImpl };
      const provider = mode === "direct" ? createDeepSeekProvider(deps) : createProxyProvider(deps);
      const request: LLMRequest = { ...base, reasoningEffort, messages: [base.messages[0],
        { role: "assistant", content: "", reasoningContent: "工具选择依据", toolCalls: [{ id: "c", name: "read", argumentsJson: "{}" }] },
        { role: "tool", content: "结果", toolCallId: "c" }] };
      const result = await provider.complete(request);
      const sent = JSON.parse((fetchImpl.mock.calls as unknown as [string, RequestInit][])[0][1].body as string);
      expect(sent).toMatchObject({ model: "deepseek-flash", ...reasoningParameters(request) });
      if (reasoningEffort === "off") expect(sent).not.toHaveProperty("reasoning_effort");
      expect(sent.messages[1].reasoning_content).toBe("工具选择依据");
      expect(result.usage).toEqual({ prompt: 10, completion: 20, total: 30, reasoning: 12, cachedPrompt: 8 });
      if (mode === "proxy") expect(result.finishReason).toBe("length");
    }
  });
  it("direct streaming requests usage and parses details", async () => {
    const fetchImpl = vi.fn(async () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: "完成" } }], usage: completion.usage })}\n\ndata: [DONE]\n\n`));
    const result = await createDeepSeekProvider({ getApiKey: async () => "test", fetchImpl }).complete({ ...base, onDelta: () => {} });
    expect(result.usage?.reasoning).toBe(12);
    expect(JSON.parse((fetchImpl.mock.calls as unknown as [string, RequestInit][])[0][1].body as string).stream_options.include_usage).toBe(true);
  });
});

describe("shared task budget", () => {
  const fake = (): LLMProvider => ({ name: "fake", complete: vi.fn(async () => ({ content: "ok", toolCalls: [], finishReason: "stop" })) });
  it("keeps reservations without usage and stops before another paid call", async () => {
    const p = fake(); const scoped = withLLMBudget(p, { calls: 4, total: 50_000, output: 1000 });
    await scoped.complete({ ...base, maxTokens: 600 });
    await expect(scoped.complete({ ...base, maxTokens: 600 })).rejects.toBeInstanceOf(LLMBudgetExceededError);
    expect(p.complete).toHaveBeenCalledTimes(1);
  });
  it("nested tool budget still consumes the parent budget", async () => {
    const p = fake(); const parent = withLLMBudget(p, { calls: 2, total: 50_000, output: 12_000 });
    const child = withLLMBudget(parent);
    await parent.complete(base); await child.complete(base);
    await expect(parent.complete(base)).rejects.toBeInstanceOf(LLMBudgetExceededError);
    expect(p.complete).toHaveBeenCalledTimes(2);
  });
  it("concurrent callers cannot reserve the same remaining budget", async () => {
    const p = fake(); const scoped = withLLMBudget(p, { calls: 10, total: 50_000, output: 4096 });
    const results = await Promise.allSettled([scoped.complete(base), scoped.complete(base)]);
    expect(results.map(r => r.status)).toEqual(["fulfilled", "rejected"]);
    expect(p.complete).toHaveBeenCalledTimes(1);
  });
  it("refunds unused reservation with measured usage, does not double-count reasoning", async () => {
    const p: LLMProvider = { name: "fake", complete: vi.fn(async () => ({ content: "ok", toolCalls: [], finishReason: "stop",
      usage: { prompt: 10, completion: 100, total: 110, reasoning: 90 } })) };
    const scoped = withLLMBudget(p, { calls: 3, total: 50_000, output: 700 });
    await scoped.complete({ ...base, maxTokens: 600 }); await scoped.complete({ ...base, maxTokens: 600 });
    expect(p.complete).toHaveBeenCalledTimes(2);
  });
});
