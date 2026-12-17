import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeepSeekProvider } from "./deepseek";
import type { LLMRequest } from "./types";

/**
 * DeepSeek provider 的响应解析(2026-09-23)。
 *
 * 存在的理由是一次实机反馈:视频那边反复拿到「模型没给出可用的 prompt(输出被 max_tokens
 * 截断)」,而**说不清到底为什么** —— 因为**非流式分支压根没读 `reasoning_content`**
 * (流式分支读了)。于是「模型只思考、不吐正文」这条路径上,调用方永远看不到推理内容,
 * 只能笼统地报「被截断」。
 *
 * 这里把两条路径都钉住:非流式也要带出 reasoning。
 */

const req = { tier: "flash", messages: [{ role: "user", content: "hi" }] } as LLMRequest;

function stubFetch(payload: unknown) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      json: async () => payload,
    } as unknown as Response;
  });
  return calls;
}

const deps = { getApiKey: async () => "sk-test" };

function nonStreamBody(message: Record<string, unknown>, finishReason = "stop") {
  return { choices: [{ message, finish_reason: finishReason }] };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createDeepSeekProvider —— 非流式响应解析", () => {
  it("带 reasoning_content → 一并带出(别丢掉「模型只思考」这个事实)", async () => {
    stubFetch(nonStreamBody({ content: "", reasoning_content: "我想了很久,但没来得及写正文" }, "length"));

    const res = await createDeepSeekProvider(deps).complete(req);

    expect(res.content).toBe("");
    expect(res.finishReason).toBe("length");
    expect(res.reasoning).toBe("我想了很久,但没来得及写正文");
  });

  it("没有 reasoning_content(普通回答)→ reasoning 为 undefined,不塞空串", async () => {
    stubFetch(nonStreamBody({ content: "正文在此" }));

    const res = await createDeepSeekProvider(deps).complete(req);

    expect(res.content).toBe("正文在此");
    expect(res.reasoning).toBeUndefined();
  });

  it("reasoning_content 是空串 → 当成没有(空串会让上游多出一个「只产出了推理内容」的假提示)", async () => {
    stubFetch(nonStreamBody({ content: "正文", reasoning_content: "" }));

    expect((await createDeepSeekProvider(deps).complete(req)).reasoning).toBeUndefined();
  });
});
it.each(['flash','pro'] as const)('直连 %s 任务统一请求 Flash 1017 官方别名',async tier=>{
 const calls=stubFetch(nonStreamBody({content:'完成'}));
 await createDeepSeekProvider(deps).complete({...req,tier});
 expect(JSON.parse(calls[0].init!.body as string).model).toBe('deepseek-flash');
});
