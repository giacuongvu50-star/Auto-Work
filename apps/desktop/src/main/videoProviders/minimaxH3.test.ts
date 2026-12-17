import { afterEach, describe, expect, it, vi } from "vitest";
import { createMinimaxVideoProvider } from "./minimaxH3";
import { prepareVideoVisualPrompt } from "@gravity/core";

/**
 * MiniMax H3 视频 provider(异步任务)。
 *
 * 这份实现的关键差异是**错误约定与图片不同**:图片是 `HTTP 200 + base_resp.status_code`,
 * 这里是标准 HTTP 状态码 + `{ error: { message } }`。所以下面把「401 / 402 / 400 各报什么」
 * 单独钉住 —— 照着图片那套写会把所有失败都变成「响应解析失败」,用户看不到该做什么。
 *
 * 这里只 mock fetch,不碰网络;轮询间隔与超时都注入成毫秒级,否则一条用例要等 10 秒。
 */

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as Response;
}

function errResponse(status: number, payload: unknown): Response {
  return {
    ok: false,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

function videoResponse(bytes: number): Response {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => new Uint8Array(bytes).buffer,
  } as unknown as Response;
}

/** 造一个 fetch stub:按调用顺序逐个返回预设响应,并记下每次请求 */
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

const TEST_OPTS = { pollIntervalMs: 1, timeoutMs: 5_000 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createMinimaxVideoProvider —— 提交阶段", () => {
  it("按 v2 的请求形状提交:model / content / resolution / duration / ratio", async () => {
    const calls = stubFetch([
      jsonResponse({ task_id: "t-1" }),
      jsonResponse({ task: { id: "t-1", status: "succeeded", content: { url: "https://cdn/x.mp4" } } }),
      videoResponse(2048),
    ]);

    await createMinimaxVideoProvider("sk-test", TEST_OPTS).generate({
      prompt: "一只猫在窗台上",
      modelId: "MiniMax-H3",
      duration: 6,
      resolution: "2K",
    });

    expect(calls[0]!.url).toBe("https://api.minimaxi.com/v2/video_generation");
    expect((calls[0]!.init?.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      model: "MiniMax-H3",
      content: [{ type: "text", text: prepareVideoVisualPrompt("一只猫在窗台上") }],
      resolution: "2K",
      duration: 6,
      // 文生视频场景 ratio 必填且不能是 adaptive —— 少了它平台直接 422
      ratio: "16:9",
    });
  });

  it("抖音任务传入 9:16 时按竖屏提交", async () => {
    const calls = stubFetch([
      jsonResponse({ task_id: "t-1" }),
      jsonResponse({ task: { id: "t-1", status: "succeeded", content: { url: "https://cdn/x.mp4" } } }),
      videoResponse(2048),
    ]);
    await createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "竖屏", modelId: "MiniMax-H3", ratio: "9:16" });
    expect(JSON.parse(String(calls[0]!.init?.body)).ratio).toBe("9:16");
  });

  it("没给参数时落到默认(768P / 该模型该分辨率的默认时长),不把 undefined 拼进请求体", async () => {
    const calls = stubFetch([
      jsonResponse({ task_id: "t-1" }),
      jsonResponse({ task: { id: "t-1", status: "succeeded", content: { url: "https://cdn/x.mp4" } } }),
      videoResponse(10),
    ]);

    await createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" });

    const body = JSON.parse(String(calls[0]!.init?.body));
    expect(body.resolution).toBe("768P");
    expect(body.duration).toBe(6); // H3 的 768P 默认取 6(Hailuo 的起步档,也是 H3 的常用档)
  });

  it("没有 task_id → 明确报错(而不是拿着 undefined 去轮询)", async () => {
    stubFetch([jsonResponse({})]);
    await expect(createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" })).rejects.toThrow(
      /没有返回 task_id/,
    );
  });
});

describe("createMinimaxVideoProvider —— 轮询阶段", () => {
  it("queued → running → succeeded:过程态通过 onProgress 冒出来,成功后下载成片", async () => {
    const calls = stubFetch([
      jsonResponse({ task_id: "t-9" }),
      jsonResponse({ task: { id: "t-9", status: "queued" } }),
      jsonResponse({ task: { id: "t-9", status: "running" } }),
      jsonResponse({
        task: { id: "t-9", status: "succeeded", content: { url: "https://cdn/out.mp4" }, resolution: "2K", duration: 8 },
      }),
      videoResponse(4096),
    ]);

    const seen: string[] = [];
    const res = await createMinimaxVideoProvider("k", TEST_OPTS).generate({
      prompt: "x",
      onProgress: (p) => seen.push(p.status),
    });

    expect(seen).toEqual(["queued", "running"]);
    expect(res.taskId).toBe("t-9");
    expect(res.buffer.byteLength).toBe(4096);
    expect(res.mimeType).toBe("video/mp4");
    // 时长与分辨率以**平台回读**为准,不用请求值(可能被平台调整)
    expect(res.durationSec).toBe(8);
    expect(res.resolution).toBe("2K");
    // 最后一步是下载成片地址(限时链接,必须立刻拉)
    expect(calls.at(-1)!.url).toBe("https://cdn/out.mp4");
  });

  it("status=failed → 抛错并带平台给的原因与任务 id", async () => {
    stubFetch([
      jsonResponse({ task_id: "t-bad" }),
      jsonResponse({ task: { id: "t-bad", status: "failed", error: { code: "1026", message: "内容不合规" } } }),
    ]);

    await expect(createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" })).rejects.toThrow(
      /生成失败\(failed\):内容不合规.*t-bad/,
    );
  });

  it("中途一次查询失败不判死刑(平台那边还在跑),连续 3 次才放弃", async () => {
    const calls = stubFetch([
      jsonResponse({ task_id: "t-flaky" }),
      errResponse(500, { error: { message: "网关抖了一下" } }),
      jsonResponse({ task: { id: "t-flaky", status: "running" } }),
      jsonResponse({ task: { id: "t-flaky", status: "succeeded", content: { url: "https://cdn/ok.mp4" } } }),
      videoResponse(32),
    ]);

    const res = await createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" });

    expect(res.buffer.byteLength).toBe(32);
    expect(calls.length).toBe(5); // 提交 + 失败一次 + 成功一次 + 终态 + 下载
  });

  it("连续失败 3 次 → 放弃并带上 task_id(任务可能还在平台侧跑)", async () => {
    stubFetch([
      jsonResponse({ task_id: "t-dead" }),
      errResponse(500, { error: { message: "boom" } }),
      errResponse(500, { error: { message: "boom" } }),
      errResponse(500, { error: { message: "boom" } }),
    ]);

    await expect(createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" })).rejects.toThrow(/t-dead/);
  });

  it("超时 → 报错带上 task_id 与「不计入额度」的说明(钱可能花了,得让人能去查)", async () => {
    stubFetch([
      jsonResponse({ task_id: "t-slow" }),
      jsonResponse({ task: { id: "t-slow", status: "running" } }), // 一直 running
    ]);

    await expect(
      createMinimaxVideoProvider("k", { pollIntervalMs: 1, timeoutMs: 5 }).generate({ prompt: "x", modelId: "MiniMax-H3" }),
    ).rejects.toThrow(/超时.*t-slow/);
  });

  it("报告成功却没给下载地址 → 明确报错", async () => {
    stubFetch([
      jsonResponse({ task_id: "t-nourl" }),
      jsonResponse({ task: { id: "t-nourl", status: "succeeded" } }),
    ]);

    await expect(createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" })).rejects.toThrow(
      /没给下载地址/,
    );
  });
});

describe("createMinimaxVideoProvider —— 错误文案(与图片接口不是一套约定)", () => {
  const cases: Array<{ status: number; message: string; expect: RegExp }> = [
    { status: 401, message: "login fail: ... (1004)", expect: /Key 无效或没有该模型的权限.*已开通/ },
    { status: 402, message: "insufficient balance", expect: /余额不足/ },
    { status: 422, message: "invalid params", expect: /拒绝了这次的参数/ },
    { status: 429, message: "rate limit", expect: /限流/ },
  ];

  for (const c of cases) {
    it(`提交阶段 HTTP ${c.status} → 给出可照做的中文(${c.expect.source.slice(0, 12)}…)`, async () => {
      stubFetch([errResponse(c.status, { error: { message: c.message } })]);
      await expect(createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" })).rejects.toThrow(c.expect);
    });
  }

  it("套餐不含 H3(真机原话)→ 说的是「去开通按量购买」,不是「参数错了」", async () => {
    // 2026-09-23 真机:TokenPlan / 视频资源包的账号调 H3 会拿到 **400 + 2013 invalid params**,
    // 消息里却明说「暂不支持 MiniMax-H3 系列模型」—— 那是计费问题,不是参数问题。
    // 按参数报会让人去翻请求体,而该做的是去平台开通。
    stubFetch([
      errResponse(400, {
        error: {
          type: "invalid_request_error",
          message: "invalid params, TokenPlan 或 Credit 暂不支持 MiniMax-H3 系列模型 (2013)",
        },
      }),
    ]);

    await expect(createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" })).rejects.toThrow(
      /套餐不支持这个模型.*按量购买/s,
    );
  });

  it("真正的参数错还要按参数报(别把所有 400 都推给计费)", async () => {
    stubFetch([errResponse(400, { error: { message: "invalid params, ratio 暂不支持 adaptive" } })]);
    await expect(createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" })).rejects.toThrow(
      /拒绝了这次的参数/,
    );
  });

  it("网关返回的不是 JSON(502 HTML)→ 不吞掉,退回落原文", async () => {
    vi.stubGlobal("fetch", async () => ({
      ok: false,
      status: 502,
      text: async () => "<html>Bad Gateway</html>",
    } as unknown as Response));

    await expect(createMinimaxVideoProvider("k", TEST_OPTS).generate({ prompt: "x", modelId: "MiniMax-H3" })).rejects.toThrow(/Bad Gateway/);
  });
});

it("人物参考图与配音按 v2 的多模态契约提交", async () => {
  const calls = stubFetch([jsonResponse({ task_id: "host" }), jsonResponse({ task: { status: "succeeded", content: { url: "https://cdn/host.mp4" } } }), videoResponse(2048)]);
  await createMinimaxVideoProvider("key", { ...TEST_OPTS, referenceImageUrl: "data:image/png;base64,AA==", referenceAudioUrl: "data:audio/mp3;base64,AA==" }).generate({ prompt: "人物说话", modelId: "MiniMax-H3", duration: 8 });
  expect(JSON.parse(String(calls[0].init?.body)).content.slice(1)).toEqual([
    { type: "image_url", image_url: { url: "data:image/png;base64,AA==" }, role: "reference_image" },
    { type: "audio_url", audio_url: { url: "data:audio/mp3;base64,AA==" }, role: "reference_audio" },
  ]);
});

it("把真实片段交给模型，先保存任务号再查询；恢复时不重复提交", async () => {
  const calls=stubFetch([jsonResponse({task_id:'ref-1'}),jsonResponse({task:{status:'succeeded',content:{url:'https://cdn/ref.mp4'}}}),videoResponse(20)]);
  const checkpoint=vi.fn(()=>expect(calls).toHaveLength(1));
  await createMinimaxVideoProvider('k',{...TEST_OPTS,onSubmitted:checkpoint}).generate({prompt:'缓慢靠近',modelId:'MiniMax-H3',referenceVideoDataUrl:'data:video/mp4;base64,AA==',referenceImageDataUrls:['data:image/png;base64,AA==','data:image/png;base64,AQ==']});
  expect(checkpoint).toHaveBeenCalledWith('ref-1');
  expect(JSON.parse(String(calls[0].init?.body)).content.slice(2)).toEqual(['AA==','AQ=='].map(s=>({type:'image_url',image_url:{url:'data:image/png;base64,'+s},role:'reference_image'})));
  expect(JSON.parse(String(calls[0].init?.body)).content[1]).toEqual({type:'video_url',video_url:{url:'data:video/mp4;base64,AA=='},role:'reference_video'});
  const resumed=stubFetch([jsonResponse({task:{status:'succeeded',content:{url:'https://cdn/ref.mp4'}}}),videoResponse(20)]);
  await createMinimaxVideoProvider('k',{...TEST_OPTS,resumeTaskId:'ref-1'}).generate({prompt:'缓慢靠近',modelId:'MiniMax-H3'});
  expect(resumed[0].url).toContain('/query/video_generation/ref-1');
  expect(resumed.some(c=>c.init?.method==='POST')).toBe(false);
});
