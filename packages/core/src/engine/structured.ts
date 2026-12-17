import { withLLMBudget } from "../providers/efficiency";
import type { LLMMessage, LLMProvider, LLMTier, ReasoningEffort } from "../providers/types";

/**
 * 结构化 LLM 调用:要求模型只输出 JSON,截断/解析失败自动重试(共 3 次);
 * provider 为 mock 时直接返回占位数据(跑通流程用)。
 */

export interface StructuredCallOptions<T> {
  provider: LLMProvider;
  tier: LLMTier;
  system: string;
  user: string;
  mockFallback: T;
  signal?: AbortSignal;
  maxTokens?: number;
  reasoningEffort?: ReasoningEffort;
  /** Optional task-specific validation; invalid results follow the JSON retry path. */
  validate?: (value: T) => boolean;
  onAttempt?: (event: { attempt: number; elapsedMs: number; status: "ok" | "invalid" | "error" }) => void;
}

const JSON_ONLY_SUFFIX =
  "\n\n输出要求:只输出一个合法的 JSON 对象本身,使用紧凑单行格式(不要缩进换行),不要包含任何解释、前后缀文本或 markdown 代码块。";

function extractJson(text: string): unknown {
  let t = text.trim();
  t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

  const candidates: string[] = [t];
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(t.slice(start, end + 1));

  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      /* 尝试修复尾逗号后再解析 */
    }
    try {
      return JSON.parse(c.replace(/,\s*([}\]])/g, "$1"));
    } catch {
      /* 换下一个候选 */
    }
  }
  throw new Error("无法从模型输出中解析 JSON");
}

export async function completeStructured<T>(opts: StructuredCallOptions<T>): Promise<T> {
  if (opts.provider.name === "mock") return opts.mockFallback;

  const messages: LLMMessage[] = [
    { role: "system", content: opts.system + JSON_ONLY_SUFFIX },
    { role: "user", content: opts.user },
  ];

  const maxTokens = opts.maxTokens ?? (opts.tier === "pro" ? 8192 : 4096);
  // All retries share an output allowance. Never replay a growing stack of failed drafts.
  const inputBytes = new TextEncoder().encode(JSON.stringify(messages)).length;
  const provider = withLLMBudget(opts.provider, { total: inputBytes * 3 + maxTokens * 3 + 12_000, output: maxTokens * 3, calls: 3 });
  const initialEffort = opts.reasoningEffort ?? (opts.tier === "pro" ? "high" : "low");
  let effort = initialEffort;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const started = performance.now();
    const res = await provider.complete({
      tier: opts.tier,
      messages,
      temperature: 0.3,
      // 计划等长输出容易触顶被截断,pro 档放宽到 8192
      maxTokens,
      reasoningEffort: effort,
      signal: opts.signal,
    }).catch(error => {
      opts.onAttempt?.({ attempt: attempt + 1, elapsedMs: Math.round(performance.now() - started), status: "error" });
      throw error;
    });
    try {
      const result = extractJson(res.content) as T;
      if (opts.validate && !opts.validate(result)) throw new Error("模型输出不符合结果结构");
      opts.onAttempt?.({ attempt: attempt + 1, elapsedMs: Math.round(performance.now() - started), status: "ok" });
      return result;
    } catch (err) {
      opts.onAttempt?.({ attempt: attempt + 1, elapsedMs: Math.round(performance.now() - started), status: "invalid" });
      lastError = err;
      const truncated = res.finishReason === "length";
      // Truncated replies need room for the answer, not more reasoning. A malformed
      // non-thinking reply may retry once at low effort, never jump straight to high.
      effort = truncated ? "off" : initialEffort === "off" ? "low" : initialEffort;
      messages.splice(2);
      messages.push(
        { role: "assistant", content: res.content.length > 1600
          ? res.content.slice(0, 800) + "\n[上次失败输出中段省略]\n" + res.content.slice(-800)
          : res.content },
        {
          role: "user",
          content: truncated
            ? "输出超长被截断了。请压缩各字段的表述(更精简),以紧凑单行 JSON 重新输出【完整】对象,确保以 } 收尾。"
            : "上一次输出无法解析为 JSON。请重新输出:只输出紧凑单行 JSON 对象本身。",
        },
      );
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** 档案送入 LLM 前去掉技术字段 */
export function stripMeta<T extends { id?: string; createdAt?: number; updatedAt?: number }>(obj: T): Omit<T, "id" | "createdAt" | "updatedAt"> {
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = obj;
  return rest;
}
