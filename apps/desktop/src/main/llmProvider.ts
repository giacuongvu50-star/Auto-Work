import { validateApiBaseUrl } from "./apiTransport";
import {
  createLLMProvider,
  withLLMBudget,
  ProxyUnavailableError,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse,
} from "@gravity/core";
import { apiBaseUrl, getApiToken } from "./apiClient";
import { getDeepseekKey } from "./secrets";
import { recordByokTextUsage } from "./media/usage/localUsage";

function meteredByok(): LLMProvider {
  const provider = createLLMProvider("deepseek", deps());
  return {
    name: provider.name,
    async complete(req) {
      const result = await provider.complete(req);
      recordByokTextUsage();
      return result;
    },
  };
}

/**
 * 客户端 LLM provider 的**唯一入口**。
 *
 * 规则(2026-09-18 Owner 拍板):
 * 1. 已登录服务端 → **平台代理**(平台托管 + 计量 + 计费走这条);
 * 2. 代理**不可用**(5xx:服务端没配平台 Key / 上游故障;**或压根连不上**:DNS / 连接被拒 /
 *    TLS / 超时 —— 两者都是平台侧的问题)**且尚未吐出任何增量** → 自动回退**自有 Key(BYOK)**;
 *    已经吐过增量的失败**不退**(已渲染的文本撤不回来,重跑会把两份答案拼一起,docs/24 §4.2.1);
 * 3. 配额耗尽(402)/ 订阅失效(403)/ 限流(429)/ 鉴权(401)**不回退** —— 那是用户侧的
 *    业务边界,拿自有 Key 绕过去等于绕过计费与防刷;
 * 4. 没登录服务端 → 自有 Key;再没有 → mock(本地演示)。
 *
 * 为什么收成一个函数:在此之前「对话走 BYOK、重算策略/计划走 proxy」**两套规则并存**,
 * 用户明明配了 Key,一点重生成却报「服务端未配置 DEEPSEEK_API_KEY」(2026-09-18 实机反馈)。
 * 新增调用点一律走这里,不要再自己拼 createLLMProvider 的参数。
 */
function deps() {
  return {
    getApiKey: async () => getDeepseekKey(),
    getApiBaseUrl: () => validateApiBaseUrl(apiBaseUrl() ?? "") || null,
    getSessionToken: () => getApiToken(),
  };
}

/**
 * 代理不可用时自动改用自有 Key;业务边界的 4xx 按原样抛。
 *
 * 回退是**整段重跑**,所以只对「还没往调用方吐过内容」的失败成立:
 * 代理吐了一半才挂掉时如果重跑,用户会看到前半段来自代理、后半段来自自有 Key 两份答案
 * 拼在一起,而已渲染的文本撤不回来。故这里给 `onDelta` / `onReasoningDelta` 包了一层
 * 记录标志,吐过就原样报错(2026-09-18,docs/24 §4.2.1)。
 */
class ProxyWithByokFallback implements LLMProvider {
  readonly name = "proxy";
  constructor(
    private readonly proxy: LLMProvider,
    private readonly byok: LLMProvider,
  ) {}

  async complete(req: LLMRequest): Promise<LLMResponse> {
    // 每次调用独立计数:标志属于这一次请求,不能挂在实例上
    let emitted = false;
    const watched: LLMRequest = {
      ...req,
      onDelta: req.onDelta
        ? (text) => {
            emitted = true;
            req.onDelta?.(text);
          }
        : undefined,
      onReasoningDelta: req.onReasoningDelta
        ? (text) => {
            emitted = true;
            req.onReasoningDelta?.(text);
          }
        : undefined,
    };

    try {
      return await this.proxy.complete(watched);
    } catch (err) {
      if (!(err instanceof ProxyUnavailableError)) throw err;
      if (emitted) {
        // 已经吐过增量:这一条不能退(见上方注释),把平台侧的失败如实报上去
        console.warn("[gravity] 平台代理中断,但已输出部分内容,不再回退自有 Key");
        throw err;
      }
      console.warn(
        "[gravity] 平台代理不可用,本次调用改用自有 Key:",
        err.message.slice(0, 160),
      );
      return this.byok.complete(req);
    }
  }
}

/** 当前该用哪个 provider(全 app 唯一入口,见文件头注释) */
function selectProvider(): LLMProvider {
  const byokKey = getDeepseekKey();
  const canProxy = Boolean(apiBaseUrl() && getApiToken());

  if (!canProxy) {
    return byokKey ? meteredByok() : createLLMProvider("mock", deps());
  }
  const proxy = createLLMProvider("proxy", deps());
  // 没配自有 Key 就不必包装:代理失败就是失败,没有可退的东西
  if (!byokKey) return proxy;
  return new ProxyWithByokFallback(proxy, meteredByok());
}

/** Scope belongs to this operation, never to the account or entire app lifetime. */
export function currentProvider(): LLMProvider {
  return withLLMBudget(selectProvider());
}

/**
 * 当前是否存在**可用的真实 provider**(平台代理或自有 Key)。
 *
 * 给「宁可不做也不静默降级成 mock」的调用方用(如评论催更草稿:scheduler 在没有真
 * provider 时应当跳过 LLM 而不是写一份 mock 文案进库)。判断逻辑留在这里,调用方不必
 * 自己拼 `apiBaseUrl() && getApiToken()` —— 那样每加一种 provider 都要改一遍调用点。
 */
export function hasRealProvider(): boolean {
  return Boolean(apiBaseUrl() && getApiToken()) || Boolean(getDeepseekKey());
}

/**
 * 没有可用真实 provider 时给用户看的提示(IPC 抛错用)。
 *
 * 说清三件事:缺什么、去哪儿配、以及**没写脏数据** —— 最后一条最重要:用户看到
 * 「已跳过」才知道自己库里的评论没被 mock 结论污染,而不是疑惑「刚才那次算不算数」。
 */
export const NO_PROVIDER_MSG =
  "未配置模型服务 —— 需要 DeepSeek Key,或登录 Gravity 服务端账号(见「设置」)。本次已跳过,不会把 mock 结果写进你的数据。";

/** 界面展示用的 provider 名(与上面的选择规则保持一致) */
export function currentProviderName(): "proxy" | "deepseek" | "mock" {
  if (apiBaseUrl() && getApiToken()) return "proxy";
  return getDeepseekKey() ? "deepseek" : "mock";
}
