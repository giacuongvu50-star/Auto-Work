import { afterEach, describe, expect, it, vi } from "vitest";
import { CONVERSATION_TIMEOUT_MS } from "../engine/timeouts";
import { createProxyProvider, ProxyUnavailableError } from "./proxy";
import type { LLMProviderDeps, LLMRequest } from "./types";

/**
 * 代理 provider 的**错误归类**测试。
 *
 * 这份测试存在的理由(2026-09-18 实机反馈):客户端 api_base_url 配成了没在跑的本机
 * 地址,`fetch` 抛 `TypeError: fetch failed`(ECONNREFUSED)。它没被归类成
 * ProxyUnavailableError → desktop 的 ProxyWithByokFallback 不回退 → 用户明明配了
 * 自有 Key,点「重生成」只看到一句「策略重算失败 fetch failed」。
 *
 * 归类规则一句话:**平台侧的问题回退(5xx / 连不上),用户侧的边界原样抛(4xx)**,
 * 用户取消(AbortError)不算代理不可用。
 */

const req = { tier: "flash", messages: [{ role: "user", content: "hi" }] } as LLMRequest;

/** 真实计时器(vitest 的假计时器只替换全局绑定,这里留一份原始引用) */
const realSetTimeout = globalThis.setTimeout;

/**
 * 给待决 promise 加一个**真实**的兜底时钟。
 *
 * 假计时器的测试里,如果被测的看门狗没起来,假 fetch 永远不会 reject —— 测试会挂到
 * vitest 的 60s 上限才报「超时」,看不出是哪一步断了。用真计时器兜底,断言失败得更快、
 * 信息也更明确。
 */
function withDeadline<T>(p: Promise<T>, ms = 2000): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_resolve, reject) => {
      realSetTimeout(() => reject(new Error("看门狗没起来:约定的静默窗口过去了,调用仍未返回")), ms);
    }),
  ]);
}

function providerWith(fetchImpl: typeof fetch) {
  const deps: LLMProviderDeps = {
    getApiKey: async () => null,
    getApiBaseUrl: () => "http://127.0.0.1:3000",
    getSessionToken: () => "gt_x",
    fetchImpl,
  };
  return createProxyProvider(deps);
}

/** 在测试里拿错误对象(而不是 expect(...).rejects 断言)以便检查 status 字段 */
async function catchError(fetchImpl: typeof fetch): Promise<unknown> {
  return providerWith(fetchImpl)
    .complete(req)
    .then(
      () => null,
      (err: unknown) => err,
    );
}

const reject = (err: unknown): typeof fetch => (() => Promise.reject(err)) as typeof fetch;
const respond = (body: string, status: number): typeof fetch =>
  (() => Promise.resolve(new Response(body, { status }))) as typeof fetch;

describe("代理 provider —— 输出预算转发", () => {
  it("给了 maxTokens → 请求体里带上 max_tokens(否则预算在代理路径上被静默忽略)", async () => {
    const calls: RequestInit[] = [];
    const impl = ((_url: unknown, init?: RequestInit) => {
      calls.push(init ?? {});
      const frames = ['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', "data: [DONE]\n\n"];
      return Promise.resolve(new Response(frames.join(""), { status: 200 }));
    }) as unknown as typeof fetch;

    await providerWith(impl).complete({ ...req, maxTokens: 6000 } as LLMRequest);

    const body = JSON.parse(String(calls[0]?.body));
    expect(body.max_tokens).toBe(6000);
  });

  it("没给 maxTokens → 请求体里**没有**这个字段(交给上游默认值,别替调用方决定)", async () => {
    const calls: RequestInit[] = [];
    const impl = ((_url: unknown, init?: RequestInit) => {
      calls.push(init ?? {});
      const frames = ['data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', "data: [DONE]\n\n"];
      return Promise.resolve(new Response(frames.join(""), { status: 200 }));
    }) as unknown as typeof fetch;

    await providerWith(impl).complete(req);

    expect(JSON.parse(String(calls[0]?.body))).not.toHaveProperty("max_tokens");
  });
});

describe("网络层失败(没拿到响应)→ ProxyUnavailableError,status=0", () => {
  it("连接被拒(ECONNREFUSED)→ 归类,消息里带得出真正原因", async () => {
    const err = await catchError(
      reject(new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:3000") })),
    );
    expect(err).toBeInstanceOf(ProxyUnavailableError);
    expect((err as ProxyUnavailableError).status).toBe(0);
    // 不能只是把 undici 那句「fetch failed」原样抛回去 —— 用户拿它没法定位问题
    expect((err as Error).message).toContain("平台代理不可达");
    expect((err as Error).message).toContain("ECONNREFUSED");
    expect((err as Error).message).toContain("http://127.0.0.1:3000");
  });

  it("双栈地址全连不上(AggregateError,真实形状)→ 归类且原因不被空 message 吞掉", async () => {
    // 这就是 Node 24 的实际形状:localhost 解析出 ::1 与 127.0.0.1,两条都 ECONNREFUSED,
    // 外层 cause 是 **message 为空** 的 AggregateError,细节在 errors 里
    const aggregate = new AggregateError([
      new Error("connect ECONNREFUSED ::1:3000"),
      new Error("connect ECONNREFUSED 127.0.0.1:3000"),
    ]);
    const err = await catchError(reject(new TypeError("fetch failed", { cause: aggregate })));
    expect(err).toBeInstanceOf(ProxyUnavailableError);
    const msg = (err as Error).message;
    expect(msg).toContain("ECONNREFUSED");
    expect(msg).toContain("127.0.0.1:3000");
  });

  it("DNS 解析失败(cause 是字符串)→ 同样归类", async () => {
    const err = await catchError(
      reject(new TypeError("fetch failed", { cause: "getaddrinfo ENOTFOUND api.example.com" })),
    );
    expect(err).toBeInstanceOf(ProxyUnavailableError);
    expect((err as Error).message).toContain("ENOTFOUND");
  });

  it("没有 cause 也归类,不至于退化回一句无从下手的 fetch failed", async () => {
    const err = await catchError(reject(new TypeError("fetch failed")));
    expect(err).toBeInstanceOf(ProxyUnavailableError);
    expect((err as Error).message).toContain("fetch failed");
  });

  it("用户取消(AbortError)**不**归类 —— 已经不要这次结果了,别拿自有 Key 再跑一遍", async () => {
    const err = await catchError(reject(new DOMException("aborted", "AbortError")));
    expect(err).not.toBeInstanceOf(ProxyUnavailableError);
    expect((err as Error).name).toBe("AbortError");
  });
});

describe("取消 + 空闲看门狗(2026-09-18 修复 c)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 永不返回的假 fetch:只在 signal abort 时 reject(复刻已实测的真实 undici 行为) */
  function hangingFetch() {
    const calls: RequestInit[] = [];
    const impl = ((_url: unknown, init?: RequestInit) => {
      calls.push(init ?? {});
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        const onAbort = () => reject(new DOMException("This operation was aborted", "AbortError"));
        if (signal?.aborted) onAbort();
        else signal?.addEventListener("abort", onAbort, { once: true });
      });
    }) as unknown as typeof fetch;
    return { impl, calls };
  }

  it("req.signal 真的传给了 fetch —— 否则「停止生成」取消不掉在途请求", async () => {
    const { impl, calls } = hangingFetch();
    const ctrl = new AbortController();
    const pending = providerWith(impl)
      .complete({ ...req, signal: ctrl.signal })
      .then(
        () => null,
        (err: unknown) => err,
      );

    ctrl.abort(); // 模拟用户点「停止生成」
    const err = (await withDeadline(pending)) as Error;
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal); // 传了
    expect(err.name).toBe("AbortError"); // 原样抛,没被当成「代理不可用」(那会拿自有 Key 重跑一遍)
    expect(err).not.toBeInstanceOf(ProxyUnavailableError);
  });

  it("连接阶段静默超时 → 归类为不可用,而不是无限等下去", async () => {
    vi.useFakeTimers();
    const { impl } = hangingFetch();
    let settled = false;
    const pending = catchError(impl).then((e) => {
      settled = true;
      return e;
    });

    // 没到点之前不能提前判死(60s 是「静默」窗口,不是「总时长」)
    await vi.advanceTimersByTimeAsync(CONVERSATION_TIMEOUT_MS - 1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const err = (await withDeadline(pending)) as ProxyUnavailableError;
    expect(err).toBeInstanceOf(ProxyUnavailableError);
    expect(err.status).toBe(0);
    expect(err.message).toContain("无响应");
  });

  it("流中途静默超时 → 归类为不可用,文案指向「响应中断」", async () => {
    vi.useFakeTimers();
    const encoder = new TextEncoder();
    let streamCtrl: ReadableStreamDefaultController<Uint8Array> | null = null;
    // 回了头、发了一段数据,然后既不写也不结束(上游僵死的典型形态)
    const stalling = ((_url: unknown, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          streamCtrl = c;
          c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "开头" } }] })}\n\n`));
        },
      });
      // 真实 undici 在 abort 时会把 body 流打错;这里照做,否则 read() 永远挂着
      init?.signal?.addEventListener("abort", () => streamCtrl?.error(new DOMException("aborted", "AbortError")), {
        once: true,
      });
      return Promise.resolve(new Response(body, { status: 200 }));
    }) as unknown as typeof fetch;

    const pending = catchError(stalling);
    await vi.advanceTimersByTimeAsync(CONVERSATION_TIMEOUT_MS);
    const err = (await withDeadline(pending)) as ProxyUnavailableError;
    expect(err).toBeInstanceOf(ProxyUnavailableError);
    expect(err.message).toContain("响应中断");
  });
});

describe("流式增量交给上层(2026-09-18,docs/24 §4.2.1)", () => {
  /** 把若干帧拼成一个 SSE 响应体 */
  function sseResponse(frames: unknown[]): Response {
    const body = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }

  const contentFrame = (text: string) => ({ choices: [{ delta: { content: text } }] });

  /** 给定帧序列,造一个「服务端就这样一段段发」的假 fetch */
  const streaming = (frames: unknown[]): typeof fetch =>
    (() => Promise.resolve(sseResponse(frames))) as typeof fetch;

  it("每收到一段就回调 onDelta —— 否则超过 60s 的生成会被渲染层误判超时", async () => {
    const frames = [contentFrame("你"), contentFrame("好"), { choices: [{ delta: {}, finish_reason: "stop" }] }];
    const seen: string[] = [];
    const res = await providerWith(streaming(frames)).complete({ ...req, onDelta: (t) => seen.push(t) });

    expect(seen).toEqual(["你", "好"]); // 逐段到达,不是最后一次性给
    expect(res.content).toBe("你好"); // 累积值仍完整
  });

  it("reasoning 增量单独回调,并汇总进 reasoning 字段(与 deepseek 对齐)", async () => {
    const frames = [
      { choices: [{ delta: { reasoning_content: "先想" } }] },
      { choices: [{ delta: { reasoning_content: "再想" } }] },
      contentFrame("答案"),
    ];
    const reasoningSeen: string[] = [];
    const res = await providerWith(streaming(frames)).complete({
      ...req,
      onReasoningDelta: (t) => reasoningSeen.push(t),
    });

    expect(reasoningSeen).toEqual(["先想", "再想"]);
    expect(res.reasoning).toBe("先想再想");
    expect(res.content).toBe("答案");
  });

  it("调用方没给回调时照常工作(不能因为没人接就崩)", async () => {
    const res = await providerWith(streaming([contentFrame("x")])).complete(req);
    expect(res.content).toBe("x");
  });
});

describe("HTTP 状态码归类", () => {
  it("5xx(服务端没配平台 Key)→ ProxyUnavailableError,status 保留", async () => {
    const err = await catchError(respond('{"error":"服务端未配置 DEEPSEEK_API_KEY"}', 500));
    expect(err).toBeInstanceOf(ProxyUnavailableError);
    expect((err as ProxyUnavailableError).status).toBe(500);
    expect((err as Error).message).toContain("proxy 500");
  });

  it("402 配额耗尽 → 普通 Error(业务边界,不能拿自有 Key 绕过计费)", async () => {
    const err = await catchError(respond('{"error":"quota_exceeded"}', 402));
    expect(err).not.toBeInstanceOf(ProxyUnavailableError);
    expect((err as Error).message).toContain("proxy 402");
  });

  it("401 未登录 → 普通 Error(同上)", async () => {
    const err = await catchError(respond('{"error":"unauthorized"}', 401));
    expect(err).not.toBeInstanceOf(ProxyUnavailableError);
  });
});
it.each(['flash','pro'] as const)('平台代理 %s 任务统一请求 Flash 1214 官方别名',async tier=>{
 const fetchImpl=vi.fn(async()=>new Response('data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}}));
 await providerWith(fetchImpl as typeof fetch).complete({...req,tier});
 const init=fetchImpl.mock.calls[0] as unknown as [string,RequestInit];
 expect(JSON.parse(init[1].body as string).model).toBe('deepseek-flash');
});
