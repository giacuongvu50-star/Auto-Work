/**
 * LLM Provider 抽象。
 * 硬约束:模型调用只允许通过 Provider 进行;core 不读环境变量、不碰密钥存储,
 * 密钥由宿主(桌面主进程)通过 deps.getApiKey 注入。
 */

/**
 * flash = 高频生成 + 可重算的结构化产出(内容 / 计划 / 复盘 / 评论);
 * pro   = 低频高价值的重推理(诊断 / 赛道推荐 / 定位 / 策略)。
 *
 * 分档依据是**可逆性**(2026-09-18 调整,依据见 docs/24 §6.3):低频、错了代价高、且是
 * 下游一切输入的那几个留 pro;高频、可反复重算、坏了重算一次就行的走 flash。
 * 别按「是不是生成任务」分 —— 计划与复盘同样是生成任务,但它们的错误可以一键重来,
 * 而诊断错了会让后面整条链路歪下去。
 */
export type LLMTier = "flash" | "pro";
/** Same Flash model, different inference effort; never rely on the upstream default. */
export type ReasoningEffort = "off" | "low" | "high";

export interface LLMUsage {
  prompt: number;
  completion: number;
  total: number;
  /** Included in completion, not an additional charge. Absent means unknown. */
  reasoning?: number;
  cachedPrompt?: number;
}

export interface LLMMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  /** role=assistant 且发起了工具调用时:携带的调用列表(回传协议需要) */
  toolCalls?: LLMToolCall[];
  /** role=tool 时:对应的 tool_call id */
  toolCallId?: string;
  /** role=tool 时:工具名 */
  name?: string;
  /** Thinking tool calls must replay their reasoning within the current turn. */
  reasoningContent?: string;
}

/** 工具定义(JSON Schema 参数) */
export interface LLMToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LLMToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface LLMRequest {
  tier: LLMTier;
  messages: LLMMessage[];
  tools?: LLMToolDef[];
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: ReasoningEffort;
  /** 流式回调:每产生一段文本调用一次 */
  onDelta?: (text: string) => void;
  /** 流式回调:每产生一段推理过程(仅 reasoning 模型)调用一次。可选,不实现 reasoning 的 provider 忽略 */
  onReasoningDelta?: (text: string) => void;
  signal?: AbortSignal;
}

export interface LLMResponse {
  content: string;
  toolCalls: LLMToolCall[];
  finishReason: string;
  /** token 用量(DeepSeek 在流尾单独发 usage chunk;mock 按 chars/4 估算)。可选:未实现 usage 提取的 provider 省略 */
  usage?: LLMUsage;
  /** 模型推理过程(只 reasoning 模型如 deepseek-v4-pro 返回;OpenAI 兼容字段 delta.reasoning_content)。
   * 流式边收边攒,本字段为累计结果。可选:不返回推理的模型省略。 */
  reasoning?: string;
}

export interface LLMProvider {
  /** 本 provider 的对话总预算（含输出）。省略时使用保守默认值，不当作模型标称容量。 */
  readonly contextBudgetTokens?: number;
  readonly name: string;
  complete(req: LLMRequest): Promise<LLMResponse>;
}

export interface LLMProviderDeps {
  /** BYOK 密钥(主进程 safeStorage 注入) */
  getApiKey: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  /** Structured background work may need a longer silent interval; proxy caps this at 180 seconds. */
  idleTimeoutMs?: number;
  /** M3 PR-A6:服务端 base URL(env GRAVITY_API_URL,桌面端 apiBaseUrl() 注入) */
  getApiBaseUrl?: () => string | null;
  /** M3 PR-A6:用户 session token(desktop setApiToken() 注入,desktop 主进程持有,渲染层零接触) */
  getSessionToken?: () => string | null;
}
