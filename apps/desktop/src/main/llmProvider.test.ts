import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./media/usage/localUsage", () => ({ recordByokTextUsage: vi.fn() }));
import { recordByokTextUsage } from "./media/usage/localUsage";

/** 这些 mock 必须在 import 被测模块之前 hoist 完成 */
vi.mock("./apiClient", () => ({
  apiBaseUrl: vi.fn(() => null),
  getApiToken: vi.fn(() => null),
}));
vi.mock("./secrets", () => ({
  getDeepseekKey: vi.fn(() => null),
}));

/** 记录每个 provider 的**调用**(构造是廉价的,该验的是哪个真被用了)*/
const called: string[] = [];

/** 假 provider 收到的请求 —— 只有回调字段(用来验「吐过增量就不回退」) */
interface FakeReq {
  onDelta?: (text: string) => void;
  onReasoningDelta?: (text: string) => void;
}
let behavior: Record<string, (req: FakeReq) => Promise<unknown>> = {};

vi.mock("@gravity/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@gravity/core")>();
  return {
    ...actual,
    createLLMProvider: vi.fn((name: string) => ({
      name,
      // req 透传给 behavior:回退规则的用例要能「先吐一段增量、再失败」
      complete: (req: FakeReq) => {
        called.push(name);
        return (behavior[name] ?? (() => Promise.resolve({ content: `${name}-ok` })))(req) as never;
      },
    })),
  };
});

import { ProxyUnavailableError } from "@gravity/core";
import { apiBaseUrl, getApiToken } from "./apiClient";
import { getDeepseekKey } from "./secrets";
import { currentProvider, currentProviderName, hasRealProvider } from "./llmProvider";

const ok = () => Promise.resolve({ content: "ok" });

beforeEach(() => {
  vi.clearAllMocks();
  called.length = 0;
  behavior = {};
  vi.mocked(apiBaseUrl).mockReturnValue(null);
  vi.mocked(getApiToken).mockReturnValue(null);
  vi.mocked(getDeepseekKey).mockReturnValue(null);
});

describe("currentProvider —— 选择规则(2026-09-18 拍板:代理优先,配置性失败回退 BYOK)", () => {
  it("未登录服务端 + 无自有 Key → mock", () => {
    expect(currentProvider().name).toBe("mock");
  });

  it("未登录 + 有自有 Key → deepseek(BYOK)", () => {
    vi.mocked(getDeepseekKey).mockReturnValue("sk-x");
    expect(currentProvider().name).toBe("deepseek");
  });

  it("已登录 → proxy(即便配了自有 Key,也优先平台代理)", () => {
    vi.mocked(apiBaseUrl).mockReturnValue("http://127.0.0.1:3000");
    vi.mocked(getApiToken).mockReturnValue("gt_x");
    vi.mocked(getDeepseekKey).mockReturnValue("sk-x");
    expect(currentProvider().name).toBe("proxy");
  });

  it("已登录但没配自有 Key → proxy(代理失败就是失败,没有可退的东西)", () => {
    vi.mocked(apiBaseUrl).mockReturnValue("http://127.0.0.1:3000");
    vi.mocked(getApiToken).mockReturnValue("gt_x");
    expect(currentProvider().name).toBe("proxy");
  });
});

describe("代理不可用时的回退(本次修复的核心)", () => {
  beforeEach(() => {
    vi.mocked(apiBaseUrl).mockReturnValue("http://127.0.0.1:3000");
    vi.mocked(getApiToken).mockReturnValue("gt_x");
    vi.mocked(getDeepseekKey).mockReturnValue("sk-x");
    behavior = {
      // 服务端没配平台 Key:proxy provider 抛 ProxyUnavailableError(5xx)
      proxy: () => Promise.reject(new ProxyUnavailableError(500, '{"error":"服务端未配置 DEEPSEEK_API_KEY"}')),
      deepseek: ok,
    };
  });

  it("代理 5xx(服务端未配 Key)→ 这一次调用改用自有 Key,不把错误抛给用户", async () => {
    const provider = currentProvider();
    const res = (await provider.complete({ messages: [] } as never)) as { content: string };
    expect(res.content).toBe("ok");
    // proxy 先被调用,失败后这一次改用 deepseek
    expect(called).toEqual(["proxy", "deepseek"]);
    expect(recordByokTextUsage).toHaveBeenCalledOnce();
  });

  it("代理**连不上**(网络层失败,status=0)→ 同样回退自有 Key(2026-09-18 实机反馈那一条)", async () => {
    behavior = {
      // 典型的「api_base_url 配了个没在跑的服务端」:fetch 抛 TypeError: fetch failed
      proxy: () =>
        Promise.reject(
          new ProxyUnavailableError(0, "无法连接 http://localhost:3000:fetch failed(connect ECONNREFUSED 127.0.0.1:3000)"),
        ),
      deepseek: ok,
    };
    const provider = currentProvider();
    const res = (await provider.complete({ messages: [] } as never)) as { content: string };
    expect(res.content).toBe("ok");
    expect(called).toEqual(["proxy", "deepseek"]);
  });

  it("代理**已经吐过增量**再失败 → 不回退 —— 已渲染的文本撤不回来,重跑会把两份答案拼一起", async () => {
    behavior = {
      // 代理流到一半断了:先回了一段内容,再抛「平台不可用」
      proxy: (req) => {
        req.onDelta?.("前半段");
        return Promise.reject(new ProxyUnavailableError(0, "网络断了"));
      },
      deepseek: ok,
    };
    const seen: string[] = [];
    const provider = currentProvider();
    await expect(provider.complete({ messages: [], onDelta: (t: string) => seen.push(t) } as never)).rejects.toThrow(
      /网络断了/,
    );
    expect(seen).toEqual(["前半段"]); // 吐过的照常交给调用方,没有被吞
    expect(called).toEqual(["proxy"]); // 关键:没有退到 deepseek
  });

  it("推理增量(reasoning)同样算「吐过」—— 推理过程也已经渲染给用户了", async () => {
    behavior = {
      proxy: (req) => {
        req.onReasoningDelta?.("推理中");
        return Promise.reject(new ProxyUnavailableError(0, "网络断了"));
      },
      deepseek: ok,
    };
    const provider = currentProvider();
    await expect(
      provider.complete({ messages: [], onReasoningDelta: () => {} } as never),
    ).rejects.toThrow(/网络断了/);
    expect(called).toEqual(["proxy"]);
    expect(recordByokTextUsage).not.toHaveBeenCalled();
  });

  it("对照组:同样失败但**还没吐过内容** → 照旧回退(这才是回退该起作用的情形)", async () => {
    behavior = {
      proxy: () => Promise.reject(new ProxyUnavailableError(0, "网络断了")),
      deepseek: ok,
    };
    const provider = currentProvider();
    const res = (await provider.complete({ messages: [], onDelta: () => {} } as never)) as { content: string };
    expect(res.content).toBe("ok");
    expect(called).toEqual(["proxy", "deepseek"]);
  });

  it("配额耗尽(402)/ 订阅失效(403)等业务边界**不回退** —— 不能拿自有 Key 绕过计费", async () => {
    behavior = {
      proxy: () => Promise.reject(new Error('proxy 402: {"error":"quota_exceeded"}')),
      deepseek: ok,
    };
    const provider = currentProvider();
    await expect(provider.complete({ messages: [] } as never)).rejects.toThrow(/402/);
    expect(called).toEqual(["proxy"]); // 没有退到 deepseek
  });

  it("代理成功时不碰自有 Key", async () => {
    behavior = { proxy: ok, deepseek: ok };
    const provider = currentProvider();
    await provider.complete({ messages: [] } as never);
    expect(called).toEqual(["proxy"]);
  });
});

it("自有 Key 直连成功计数，失败与模拟调用不计数", async () => {
  await currentProvider().complete({ messages: [] } as never);
  expect(recordByokTextUsage).not.toHaveBeenCalled();
  vi.mocked(getDeepseekKey).mockReturnValue("sk-x");
  await currentProvider().complete({ messages: [] } as never);
  expect(recordByokTextUsage).toHaveBeenCalledOnce();
  behavior.deepseek = async () => { throw new Error("网络中断"); };
  await expect(currentProvider().complete({ messages: [] } as never)).rejects.toThrow("网络中断");
  expect(recordByokTextUsage).toHaveBeenCalledOnce();
});

describe("hasRealProvider / currentProviderName(界面与「宁可不做也不降级」的调用方用)", () => {
  it("既无代理也无自有 Key → false", () => {
    expect(hasRealProvider()).toBe(false);
  });

  it("只有平台代理 → true(这正是原 commentFollowup 漏掉的一支)", () => {
    vi.mocked(apiBaseUrl).mockReturnValue("http://127.0.0.1:3000");
    vi.mocked(getApiToken).mockReturnValue("gt_x");
    expect(hasRealProvider()).toBe(true);
    expect(currentProviderName()).toBe("proxy");
  });

  it("只有自有 Key → true / deepseek", () => {
    vi.mocked(getDeepseekKey).mockReturnValue("sk-x");
    expect(hasRealProvider()).toBe(true);
    expect(currentProviderName()).toBe("deepseek");
  });

  it("都没有 → mock", () => {
    expect(currentProviderName()).toBe("mock");
  });
});
