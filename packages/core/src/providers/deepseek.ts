import { reasoningParameters, readLLMUsage, type ApiUsage } from "./efficiency";
import { TEXT_MODEL } from "./textModel";
import type {
  LLMMessage,
  LLMProvider,
  LLMProviderDeps,
  LLMRequest,
  LLMResponse,
  LLMTier,
  LLMToolCall,
} from "./types";
import { describeFetchError, isAbortError } from "../network";

/**
 * DeepSeek V4 Provider(OpenAI ChatCompletions 兼容接口)。
 * 注意:旧别名 deepseek-chat / deepseek-reasoner 已于 2026-07-24 退役,禁止使用。
 */

const BASE_URL = "https://api.deepseek.com";

const MODEL_BY_TIER: Record<LLMTier, string> = {
  flash: TEXT_MODEL,
  pro: TEXT_MODEL,
};

interface OpenAIToolCallDelta {
  index: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

/** OpenAI 兼容 reasoning 模型 delta 字段(reasoning_content 与 content 并行流) */
interface ReasoningDelta {
  content?: string | null;
  tool_calls?: OpenAIToolCallDelta[];
  /** 仅 reasoning 模型(DeepSeek V4-pro / OpenAI o1 / 等) */
  reasoning_content?: string | null;
}

function toApiMessages(messages: LLMMessage[]): unknown[] {
  return messages.map((m) => {
    if (m.role === "assistant" && m.toolCalls?.length) {
      return {
        role: "assistant",
        content: m.content || null,
        ...(m.reasoningContent !== undefined ? { reasoning_content: m.reasoningContent } : {}),
        tool_calls: m.toolCalls.map((t) => ({
          id: t.id,
          type: "function",
          function: { name: t.name, arguments: t.argumentsJson },
        })),
      };
    }
    if (m.role === "tool") {
      return { role: "tool", content: m.content, tool_call_id: m.toolCallId };
    }
    return { role: m.role, content: m.content };
  });
}

export function createDeepSeekProvider(deps: LLMProviderDeps): LLMProvider {
  const doFetch = deps.fetchImpl ?? fetch;

  return {
    name: "deepseek",

    async complete(req: LLMRequest): Promise<LLMResponse> {
      const apiKey = await deps.getApiKey();
      if (!apiKey) {
        throw new Error("未配置 DeepSeek API Key,请在「设置」中填写(或切换到 mock 模式)");
      }

      const body: Record<string, unknown> = {
        model: MODEL_BY_TIER[req.tier],
        ...reasoningParameters(req),
        messages: toApiMessages(req.messages),
        temperature: req.temperature ?? (req.tier === "flash" ? 0.8 : 0.4),
        max_tokens: req.maxTokens ?? 4096,
        stream: Boolean(req.onDelta),
        ...(req.onDelta ? { stream_options: { include_usage: true } } : {}),
      };
      if (req.tools?.length) {
        body.tools = req.tools.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.parameters },
        }));
      }

      const res = await doFetch(`${BASE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: req.signal,
      }).catch((error: unknown) => {
        if (isAbortError(error) || req.signal?.aborted) throw error;
        const detail = describeFetchError(error).replaceAll(apiKey, "[密钥已隐藏]");
        throw new Error(`无法连接 DeepSeek 描述与文案服务，请检查网络后重试。原因：${detail}`, { cause: error });
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        if (res.status === 401) throw new Error("DeepSeek API Key 无效(401),请到设置中检查");
        if (res.status === 402) throw new Error("DeepSeek 账户余额不足(402)");
        throw new Error(`DeepSeek 请求失败 HTTP ${res.status}:${detail.slice(0, 300)}`);
      }

      if (!req.onDelta) {
        const json = (await res.json()) as {
          usage?: ApiUsage;
          choices: {
            message: {
              content: string | null;
              /** 仅 reasoning 模型有(与正文分开返回,流式那边叫 delta.reasoning_content) */
              reasoning_content?: string | null;
              tool_calls?: { id: string; function: { name: string; arguments: string } }[];
            };
            finish_reason: string;
          }[];
        };
        const choice = json.choices[0];
        return {
          content: choice.message.content ?? "",
          toolCalls: (choice.message.tool_calls ?? []).map((t) => ({
            id: t.id,
            name: t.function.name,
            argumentsJson: t.function.arguments,
          })),
          finishReason: choice.finish_reason,
          usage: readLLMUsage(json.usage),
          // ⚠️ 非流式也要把推理内容带出来。原先只有流式分支读它,于是「模型只思考、
          // 不吐正文」这条路径上调用方**永远看不到推理内容**,只能笼统地说
          // 「被 max_tokens 截断」—— 说不清真实原因(2026-09-23 实机反馈)。
          reasoning: choice.message.reasoning_content?.length ? choice.message.reasoning_content : undefined,
        };
      }

      // 流式(SSE)
      if (!res.body) throw new Error("DeepSeek 返回空响应流");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let content = "";
      let finishReason = "stop";
      const toolCallMap = new Map<number, { id: string; name: string; argumentsJson: string }>();
      // DeepSeek 在流尾单独发 usage chunk(choices 为空,顶层有 usage 字段)
      let usage: LLMResponse["usage"];
      // reasoning 模型(DeepSeek V4-pro 等)在 delta 里单独发 reasoning_content,跟 content 并行流
      let reasoning = "";

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) return;
        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") return;
        let chunk: {
          choices?: {
            delta?: ReasoningDelta;
            finish_reason?: string | null;
          }[];
          // 顶层 usage(流尾 chunk 携带)
          usage?: ApiUsage;
        };
        try {
          chunk = JSON.parse(payload);
        } catch {
          return; // 忽略无法解析的行
        }
        // 顶层 usage(独立 chunk)
        usage = readLLMUsage(chunk.usage) ?? usage;
        const choice = chunk.choices?.[0];
        if (!choice) return;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta;
        if (!delta) return;
        // reasoning 流(只 reasoning 模型才有;普通模型此字段始终 undefined)
        if (delta.reasoning_content) {
          reasoning += delta.reasoning_content;
          req.onReasoningDelta?.(delta.reasoning_content);
        }
        if (delta.content) {
          content += delta.content;
          req.onDelta?.(delta.content);
        }
        for (const tc of delta.tool_calls ?? []) {
          const existing = toolCallMap.get(tc.index) ?? { id: "", name: "", argumentsJson: "" };
          if (tc.id) existing.id = tc.id;
          if (tc.function?.name) existing.name = tc.function.name;
          if (tc.function?.arguments) existing.argumentsJson += tc.function.arguments;
          toolCallMap.set(tc.index, existing);
        }
      };

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) handleLine(line);
      }
      if (buffer) handleLine(buffer);

      const toolCalls: LLMToolCall[] = [...toolCallMap.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, t]) => t);

      return {
        content,
        toolCalls,
        finishReason,
        usage,
        reasoning: reasoning.length > 0 ? reasoning : undefined,
      };
    },
  };
}
