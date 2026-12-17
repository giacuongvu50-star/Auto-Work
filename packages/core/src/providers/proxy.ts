import { reasoningParameters, readLLMUsage, type ApiUsage } from "./efficiency";
import { TEXT_MODEL } from "./textModel";
import { CONVERSATION_TIMEOUT_MS } from "../engine/timeouts";
import { describeFetchError, isAbortError } from "../network";
import type {
  LLMMessage,
  LLMProvider,
  LLMProviderDeps,
  LLMRequest,
  LLMResponse,
  LLMToolCall,
} from "./types";

/**
 * 服务端代理 LLM Provider(24-A §7.3 / PR-A6)
 *
 * 走 `POST {apiBaseUrl}/api/v1/proxy/llm`,带 Bearer session token。
 * 服务端自己数 token(防刷),客户端不需要也不能传 prompt/completion_tokens。
 * 流式响应解析(OpenAI 兼容)→ 拼成 LLMResponse。
 */

interface OpenAIToolCallDelta {
  index: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface ChatCompletionChunk {
  choices?: Array<{
    delta?: {
      content?: string | null;
      /** 仅 reasoning 模型(deepseek-v4-pro 等)有;与 content 并行流 */
      reasoning_content?: string | null;
      tool_calls?: OpenAIToolCallDelta[];
    };
    finish_reason?: string | null;
  }>;
  usage?: ApiUsage;
}

/**
 * 代理**本身不可用**:5xx(服务端没配平台 Key / 上游挂了),压根没连上(网络层失败),
 * 或连上了但 60s 没有任何数据(静默僵死)。后两者没有 HTTP 状态码,status 记 0。
 *
 * 与业务边界要分开:402 配额耗尽 / 403 订阅失效 / 429 限流 / 401 未登录 —— 那些是
 * **用户侧**的边界,客户端不该拿自有 Key 绕过去(等于绕过计费与防刷);平台侧的问题
 * 回退到自有 Key 让用户能继续干活是合理的(docs/24 §4.2 路由规则的补充)。
 */
export class ProxyUnavailableError extends Error {
  readonly status: number;
  constructor(status: number, detail: string) {
    // status=0 = 没拿到响应(连不上 / DNS / TLS / 超时),不是 HTTP 状态码,别拼成「proxy 0:」
    super(status > 0 ? `proxy ${status}: ${detail}` : `平台代理不可达:${detail}`);
    this.name = "ProxyUnavailableError";
    this.status = status;
  }
}

export function createProxyProvider(deps: LLMProviderDeps): LLMProvider {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) {
    throw new Error("proxy provider 需要 fetch(globalThis.fetch 或 deps.fetchImpl)");
  }
  const getBase = deps.getApiBaseUrl;
  const getToken = deps.getSessionToken;
  if (!getBase || !getToken) {
    throw new Error(
      "proxy provider 缺少 getApiBaseUrl / getSessionToken,desktop 端没注入 — 检查 createLLMProvider 调用",
    );
  }

  return {
    name: "proxy",
    async complete(req: LLMRequest): Promise<LLMResponse> {
      const base = getBase();
      const token = getToken();
      if (!base) {
        throw new Error("proxy provider: apiBaseUrl 未配置(GRAVITY_API_URL 未设)");
      }
      if (!token) {
        throw new Error("proxy provider: session token 不存在(未登录?)");
      }

      const model = TEXT_MODEL;
      const messages = req.messages.map(toApiMessage);
      const tools = req.tools?.map((t) => ({
        type: "function" as const,
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));

      // ---- 取消 + 空闲看门狗(2026-09-18 修复 c)----
      //
      // 取消:`req.signal`(停止生成 / 对话看门狗)此前**没往 fetch 传**,于是用户点了停止,
      // 代理请求照旧在跑、SSE 照旧在收,直到读完为止。用 AbortSignal.any 与自己的超时
      // 合并(fetcher.ts 同款做法),两路取消都能打断在途请求。
      //
      // 超时:此前没有任何超时,服务端「接了连接但不回数据」(进程僵死 / 网络静默丢包)
      // 会让调用方无限等 —— 重算那条路没有对话看门狗兜底,只能重启应用。这里按全 app
      // 既有的「60 秒没动静 = 卡死」口径(engine/timeouts.ts)计时,**每收到一段数据就重置**:
      // 静默 60s 才算死,而不是「整轮调用超过 60s」—— 后者会误杀正常的慢生成。
      const ctrl = new AbortController();
      const idleTimeout=Number.isFinite(deps.idleTimeoutMs)?Math.max(10_000,Math.min(180_000,deps.idleTimeoutMs!)):CONVERSATION_TIMEOUT_MS;
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const armIdleWatchdog = (): void => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timedOut = true;
          ctrl.abort();
        }, idleTimeout);
      };
      const signal = req.signal ? AbortSignal.any([req.signal, ctrl.signal]) : ctrl.signal;
      const idleSeconds = idleTimeout / 1000;

      try {
        armIdleWatchdog();
        let r: Response;
        try {
          r = await fetchImpl(`${base}/api/v1/proxy/llm`, {
            redirect: "error",
            method: "POST",
            headers: {
              "content-type": "application/json",
              authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              model,
              ...reasoningParameters(req),
              messages,
              stream: true,
              temperature: req.temperature,
              tools,
              // 输出预算要**发出去**:这条链路原先只发 model/messages/temperature,
              // 于是调用方设的 maxTokens 在代理路径上被静默忽略(2026-09-23 修)。
              // 服务端会夹区间,这里原样带上即可。
              ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
              request_dedupe_key: `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            }),
            signal,
          });
        } catch (err) {
          // 自己的看门狗超时优先判定:它中止出来的也是 AbortError,与「用户取消」同形
          if (timedOut) throw new ProxyUnavailableError(0, `${base} 无响应(超过 ${idleSeconds}s)`);
          // 取消不是「代理不可用」:用户已经不要这次结果了,别拿自有 Key 再跑一遍
          if (isAbortError(err)) throw err;
          // 网络层就没拿到响应 —— 没有 status 可判,但这同样属于平台侧不可用,必须回退。
          // 实机反馈(2026-09-18):客户端 api_base_url 配成了没在跑的本机地址,这里抛
          // 「fetch failed」不再被归类 → 不回退 BYOK → 用户配了 Key 也只见「策略重算失败」。
          throw new ProxyUnavailableError(0, `无法连接 ${base}:${describeFetchError(err)}`);
        }
        if (!r.ok || !r.body) {
          const body = await r.text().catch(() => "");
          // 5xx = 平台侧不可用(未配平台 Key / 上游故障)→ 类型化,调用方据此决定是否
          // 回退自有 Key;4xx 是业务边界(配额 / 订阅 / 限流 / 鉴权),按原样抛普通 Error。
          if (r.status >= 500) throw new ProxyUnavailableError(r.status, body.slice(0, 200));
          throw new Error(`proxy ${r.status}: ${body.slice(0, 200)}`);
        }

        // 解析 SSE 流
        const reader = r.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let content = "";
        let reasoning = "";
        const toolCalls: LLMToolCall[] = [];
        let usage: LLMResponse["usage"];
        let finishReason = "stop";

        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          // 有数据进来就重置看门狗:计的是「静默」而不是「总时长」,正常的慢生成不受影响
          armIdleWatchdog();
          buffer += decoder.decode(value, { stream: true });
          for (;;) {
            const sep = buffer.indexOf("\n\n");
            if (sep < 0) break;
            const block = buffer.slice(0, sep);
            buffer = buffer.slice(sep + 2);
            for (const line of block.split("\n")) {
              if (!line.startsWith("data: ")) continue;
              const data = line.slice(6);
              if (data === "[DONE]") continue;
              try {
                const json = JSON.parse(data) as ChatCompletionChunk;
                const choice = json.choices?.[0];
                if (choice?.finish_reason) finishReason = choice.finish_reason;
                // 边收边交给上层(2026-09-18):服务端本来就是边收边转的,客户端此前只累积
                // 不回调 —— 于是代理模式下对话没有增量渲染,且渲染层的 60s 流超时收不到
                // 续命事件,会把超过 60s 的正常生成误判成超时并主动取消(见 docs/24 §4.2.1)。
                if (choice?.delta?.content) {
                  content += choice.delta.content;
                  req.onDelta?.(choice.delta.content);
                }
                if (choice?.delta?.reasoning_content) {
                  reasoning += choice.delta.reasoning_content;
                  req.onReasoningDelta?.(choice.delta.reasoning_content);
                }
                if (choice?.delta?.tool_calls) {
                  for (const tc of choice.delta.tool_calls) {
                    if (typeof tc.index === "number") {
                      if (!toolCalls[tc.index]) {
                        toolCalls[tc.index] = { id: tc.id ?? "", name: "", argumentsJson: "" };
                      }
                      if (tc.id) toolCalls[tc.index].id = tc.id;
                      if (tc.function?.name) toolCalls[tc.index].name += tc.function.name;
                      if (tc.function?.arguments) {
                        toolCalls[tc.index].argumentsJson += tc.function.arguments;
                      }
                    }
                  }
                }
                usage = readLLMUsage(json.usage) ?? usage;
              } catch {
                // 非 JSON 帧忽略
              }
            }
          }
        }

        return {
          content: content || "",
          toolCalls,
          finishReason,
          // 与 deepseek provider 对齐:reasoning 模型单独发的推理过程,一起交给上层
          reasoning: reasoning.length > 0 ? reasoning : undefined,
          usage,
        };
      } catch (err) {
        // 已经归好类的(连不上 / 5xx / 连接超时)原样抛:别再包一层,否则fetch 阶段的
        // 超时文案会被下面的「响应中断」盖掉,报错就指错了地方
        if (err instanceof ProxyUnavailableError) throw err;
        // 看门狗在**流中途**超时:read() 抛的是流被中止的错(不是 fetch 的),单独归类
        if (timedOut) throw new ProxyUnavailableError(0, `${base} 响应中断(${idleSeconds}s 无数据)`);
        throw err;
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}

function toApiMessage(m: LLMMessage): unknown {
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
    return {
      role: "tool",
      tool_call_id: m.toolCallId ?? "",
      content: m.content,
    };
  }
  return { role: m.role, content: m.content };
}
