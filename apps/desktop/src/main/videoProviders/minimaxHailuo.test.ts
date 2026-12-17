import { afterEach, describe, expect, it, vi } from "vitest";
import { createMinimaxHailuoProvider } from "./minimaxHailuo";
import { prepareVideoVisualPrompt } from "@gravity/core";

/**
 * 海螺 2.3 视频 provider(**v1 接口**)。
 *
 * 与 H3 那套的差异是本文件的重点,三处都容易照抄错:
 *   1. 错误是 `HTTP 200 + base_resp.status_code`(不是 H3 的标准 HTTP 码);
 *   2. 成功只给 `file_id`,要再调 `files/retrieve` 换下载链接(多一步);
 *   3. 状态名首字母大写(`Preparing` / `Processing` / `Success` / `Fail`)。
 */

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

function videoResponse(bytes: number): Response {
  return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(bytes).buffer } as unknown as Response;
}

function stubFetch(responses: Array<Response | (() => Response)>) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let i = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = responses[Math.min(i++, responses.length - 1)]!;
    return typeof next === "function" ? next() : next;
  });
  return calls;
}

const OK = { status_code: 0, status_msg: "success" };
const TEST_OPTS = { pollIntervalMs: 1, timeoutMs: 5_000 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createMinimaxHailuoProvider —— 提交", () => {
  it("按 v1 的请求形状提交(model / prompt / duration / resolution)", async () => {
    const calls = stubFetch([
      jsonResponse({ task_id: "task-1", base_resp: OK }),
      jsonResponse({ status: "Success", file_id: "f-1", base_resp: OK }),
      jsonResponse({ file: { download_url: "https://cdn/out.mp4" }, base_resp: OK }),
      videoResponse(2048),
    ]);

    const res = await createMinimaxHailuoProvider("sk-test", TEST_OPTS).generate({
      prompt: "一只猫在窗台上",
      modelId: "MiniMax-Hailuo-2.3",
      duration: 10,
    });

    expect(calls[0]!.url).toBe("https://api.minimaxi.com/v1/video_generation");
    expect((calls[0]!.init?.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      model: "MiniMax-Hailuo-2.3",
      prompt: prepareVideoVisualPrompt("一只猫在窗台上"),
      prompt_optimizer: false,
      duration: 10,
      resolution: "768P",
    });
    expect(res.taskId).toBe("task-1");
    expect(res.buffer.byteLength).toBe(2048);
    expect(res.durationSec).toBe(10);
    expect(res.prompt).toContain("失焦的抽象色块与线条");
  });

  it("没给时长 → 落到该组合的默认档(768P 是 6 秒,不是 H3 那种「区间里随便挑一个」)", async () => {
    const calls = stubFetch([
      jsonResponse({ task_id: "t", base_resp: OK }),
      jsonResponse({ status: "Success", file_id: "f", base_resp: OK }),
      jsonResponse({ file: { download_url: "https://cdn/x.mp4" }, base_resp: OK }),
      videoResponse(8),
    ]);

    await createMinimaxHailuoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-Hailuo-2.3" });

    expect(JSON.parse(String(calls[0]!.init?.body)).duration).toBe(6);
  });
});

describe("createMinimaxHailuoProvider —— 查询与取件", () => {
  it("Preparing → Processing → Success:进度冒出来,再拿 file_id 换链接下载", async () => {
    const calls = stubFetch([
      jsonResponse({ task_id: "t-9", base_resp: OK }),
      jsonResponse({ status: "Preparing", base_resp: OK }),
      jsonResponse({ status: "Processing", base_resp: OK }),
      jsonResponse({ status: "Success", file_id: "file-9", base_resp: OK }),
      jsonResponse({ file: { download_url: "https://cdn/final.mp4" }, base_resp: OK }),
      videoResponse(4096),
    ]);

    const seen: string[] = [];
    const res = await createMinimaxHailuoProvider("k", TEST_OPTS).generate({
      prompt: "x",
      modelId: "MiniMax-Hailuo-2.3",
      onProgress: (p) => seen.push(p.status),
    });

    expect(seen).toEqual(["queued", "running"]);
    // 查询用 query 参数而不是路径(H3 是路径);状态名首字母大写
    expect(calls[1]!.url).toContain("/v1/query/video_generation?task_id=t-9");
    // **多一步**:file_id → files/retrieve → download_url
    expect(calls[4]!.url).toContain("/v1/files/retrieve?file_id=file-9");
    expect(calls[5]!.url).toBe("https://cdn/final.mp4");
    expect(res.buffer.byteLength).toBe(4096);
  });

  it("status=Fail → 明确失败(而不是一直等到超时)", async () => {
    stubFetch([
      jsonResponse({ task_id: "t-bad", base_resp: OK }),
      jsonResponse({ status: "Fail", base_resp: OK }),
    ]);

    await expect(
      createMinimaxHailuoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-Hailuo-2.3" }),
    ).rejects.toThrow(/视频生成失败.*t-bad/);
  });

  it("报告成功却没给 file_id → 报错", async () => {
    stubFetch([
      jsonResponse({ task_id: "t-nofile", base_resp: OK }),
      jsonResponse({ status: "Success", base_resp: OK }),
    ]);

    await expect(
      createMinimaxHailuoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-Hailuo-2.3" }),
    ).rejects.toThrow(/没给 file_id/);
  });

  it("查询连续失败 → 放弃并带上 task_id(任务可能还在平台侧跑)", async () => {
    stubFetch([
      jsonResponse({ task_id: "t-dead", base_resp: OK }),
      jsonResponse({ base_resp: { status_code: 1002, status_msg: "限流" } }),
    ]);

    await expect(
      createMinimaxHailuoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-Hailuo-2.3" }),
    ).rejects.toThrow(/t-dead/);
  });
});

describe("createMinimaxHailuoProvider —— 错误文案(v1 走 base_resp)", () => {
  it("业务错码(HTTP 200 + base_resp)→ 按码给中文,不当成成功", async () => {
    stubFetch([jsonResponse({ base_resp: { status_code: 1008, status_msg: "insufficient balance" } })]);
    await expect(
      createMinimaxHailuoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-Hailuo-2.3" }),
    ).rejects.toThrow(/1008 账号余额不足/);
  });

  it("Key 无效(1004)→ 指路设置页", async () => {
    stubFetch([jsonResponse({ base_resp: { status_code: 1004, status_msg: "login fail" } })]);
    await expect(
      createMinimaxHailuoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-Hailuo-2.3" }),
    ).rejects.toThrow(/API Key 无效\(1004\).*设置页/);
  });

  it("套餐不含该模型(2013 里写着「暂不支持」)→ 说清哪一档归哪个套餐", async () => {
    // 真机同理:H3 报的是这句,海螺理论上也会对不支持的账号这么回
    stubFetch([
      jsonResponse({
        base_resp: { status_code: 2013, status_msg: "invalid params, 暂不支持 MiniMax-Hailuo-2.3 系列模型" },
      }),
    ]);
    await expect(
      createMinimaxHailuoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-Hailuo-2.3" }),
    ).rejects.toThrow(/套餐不支持这个模型.*海螺系列在视频资源包里/s);
  });

  it("HTTP 层也看(网关 502)→ 原文带出来", async () => {
    stubFetch([jsonResponse({}, 502)]);
    await expect(
      createMinimaxHailuoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-Hailuo-2.3" }),
    ).rejects.toThrow(/MiniMax/);
  });
});

it('不支持视频参考的模型明确拒绝，不静默退回纯文本生成',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 await expect(createMinimaxHailuoProvider('k').generate({prompt:'参考运镜',referenceVideoDataUrl:'data:video/mp4;base64,AA=='})).rejects.toThrow('参考');
 expect(fetch).not.toHaveBeenCalled();
});
it('不把参考图静默降级为纯文本生成',async()=>{
 await expect(createMinimaxHailuoProvider('k').generate({prompt:'参考图构图',referenceImageDataUrls:['data:image/png;base64,AA==']})).rejects.toThrow('参考图');
});

it('恢复海螺任务直接查询原编号，不再次创建',async()=>{
 const submitted=vi.fn();const calls=stubFetch([jsonResponse({status:'Success',file_id:'file'}),jsonResponse({file:{download_url:'https://media.test/video.mp4'}}),videoResponse(100)]);
 const result=await createMinimaxHailuoProvider('key',{resumeTaskId:'existing',onSubmitted:submitted,pollIntervalMs:0}).generate({prompt:'test',modelId:'MiniMax-Hailuo-2.3',resolution:'768P',duration:6});
 expect(result.taskId).toBe('existing');expect(calls.some(c=>c.init?.method==='POST')).toBe(false);expect(submitted).not.toHaveBeenCalled();
});
