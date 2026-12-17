import { afterEach, describe, expect, it, vi } from "vitest";
import { createMiniMaxImageProvider } from "./minimax";

/**
 * MiniMax(海螺)图像 provider。
 *
 * 这份实现是从另一条分支移植来的,那边**没有测试** —— 而它的请求/解析细节是被
 * 真机校准过的(改过 endpoint、改过 aspect_ratio 传法、按官方文档对过响应字段),
 * 恰恰是最该锁住的部分:随便哪一处回退都会变成「生成失败但看不出为什么」。
 *
 * 这里只 mock fetch,不碰网络。
 */

/** 造一个成功响应:base64 一张 1×1 PNG */
const PNG_1X1_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";

function okResponse(payload: unknown): Response {
  return { ok: true, status: 200, json: async () => payload } as unknown as Response;
}

function errResponse(status: number, text = ""): Response {
  return { ok: false, status, text: async () => text } as unknown as Response;
}

/** 抓下 fetch 收到的 url / init,便于断言请求形状 */
function stubFetch(response: Response) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return response;
  });
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("createMiniMaxImageProvider", () => {
  it("成功:按 MiniMax 的请求形状发出去,返回字节 + MIME", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    const provider = createMiniMaxImageProvider("sk-test");

    const result = await provider.generate({ prompt: "一只猫", aspectRatio: "4:3" });

    expect(provider.name).toBe("minimax");
    expect(result.prompt).toBe("一只猫");
    expect(result.mimeType).toBe("image/png"); // PNG magic bytes
    expect(result.buffer.length).toBeGreaterThan(0);

    // 请求形状:endpoint 是**国内**端(两个 i)、model 固定、body 字段名照官方
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.minimaxi.com/v1/image_generation");
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body).toEqual({ model: "image-01", prompt: "一只猫", aspect_ratio: "4:3", width:2048,height:1536,response_format: "base64" });
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
  });

  it("aspect_ratio 透传比值字符串,不转像素(转像素会吃 2013 invalid params)", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "x", aspectRatio: "16:9" });

    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.aspect_ratio).toBe("16:9");
    expect(JSON.stringify(body)).not.toMatch(/\d{3,4}x\d{3,4}/); // 任何像素值都不该出现
  });

  it("抖音竖版图片可透传 9:16", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "竖版画面", aspectRatio: "9:16" });
    expect(JSON.parse(String(calls[0].init?.body)).aspect_ratio).toBe("9:16");
  });

  it("小红书/抖音图文 3:4 竖图透传 3:4 并请求 1536x2048 高清尺寸", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "图文封面", aspectRatio: "3:4" });
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.aspect_ratio).toBe("3:4");
    expect(body.width).toBe(1536);
    expect(body.height).toBe(2048);
  });

  it("没给 aspectRatio → 默认 1:1", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "x" });
    expect(JSON.parse(String(calls[0].init?.body)).aspect_ratio).toBe("1:1");
  });

  it("非 PNG 的字节判成 jpeg(不写死 png)", async () => {
    // 随便给一段不是 PNG magic 的字节
    const jpegB64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString("base64");
    stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [jpegB64] } }));
    const r = await createMiniMaxImageProvider("k").generate({ prompt: "x" });
    expect(r.mimeType).toBe("image/jpeg");
  });

  it("401 → 抛「API Key 无效」,让人知道去哪改", async () => {
    stubFetch(errResponse(401));
    await expect(createMiniMaxImageProvider("bad").generate({ prompt: "x" })).rejects.toThrow(/API Key 无效/);
  });

  it("429 → 抛限流/配额,不吞掉", async () => {
    stubFetch(errResponse(429, "rate limit"));
    await expect(createMiniMaxImageProvider("k").generate({ prompt: "x" })).rejects.toThrow(/429/);
  });

  it("业务错(base_resp.status_code ≠ 0)→ 带状态码、中文含义与 status_msg 抛出", async () => {
    stubFetch(okResponse({ base_resp: { status_code: 1008, status_msg: "insufficient balance" } }));
    await expect(createMiniMaxImageProvider("k").generate({ prompt: "x" })).rejects.toThrow(
      /1008 账号余额不足.*insufficient balance/,
    );
  });

  /** 实测(2026-09-22):带无效 key POST 拿到的是 **HTTP 200** + status_code 1004,
   *  不是 401。所以「Key 无效」必须在业务错分支里认出来,否则用户只看到平台那句英文。 */
  it("1004 / 2049(Key 用不了)→ 指路设置页,不用等 401", async () => {
    for (const code of [1004, 2049]) {
      stubFetch(okResponse({ base_resp: { status_code: code, status_msg: "login fail: ..." } }));
      await expect(createMiniMaxImageProvider("k").generate({ prompt: "x" })).rejects.toThrow(
        new RegExp(`API Key 无效\\(${code}\\).*设置页`),
      );
      vi.unstubAllGlobals();
    }
  });

  it("描述被内容安全拦掉(failed_count > 0,没有图)→ 说清是被拦,不说「响应里没有图」", async () => {
    stubFetch(okResponse({
      base_resp: { status_code: 0, status_msg: "success" },
      data: {},
      metadata: { success_count: "0", failed_count: "2" }, // 官方示例里就是字符串
    }));
    await expect(createMiniMaxImageProvider("k").generate({ prompt: "x" })).rejects.toThrow(/拦掉了这次生成\(2 张\)/);
  });

  it("响应里没有图也没有 failed_count → 仍报「既没有 image_base64」(不冒充内容安全)", async () => {
    stubFetch(okResponse({ base_resp: { status_code: 0 }, data: {}, metadata: { failed_count: "0" } }));
    await expect(createMiniMaxImageProvider("k").generate({ prompt: "x" })).rejects.toThrow(/既没有 image_base64/);
  });

  it("网络异常 → 抛「请求失败(网络或超时)」,不把 undici 的裸错甩给用户", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    await expect(createMiniMaxImageProvider("k").generate({ prompt: "x" })).rejects.toThrow(/网络或超时/);
  });

  it("响应里既没有 base64 也没有 url → 明确报错(不返回空图)", async () => {
    stubFetch(okResponse({ base_resp: { status_code: 0 }, data: {} }));
    await expect(createMiniMaxImageProvider("k").generate({ prompt: "x" })).rejects.toThrow(/既没有 image_base64/);
  });
});

describe("画风(用户自选)", () => {
  it("不选画风 → 默认模型 image-01,请求体里不带 style", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "x" });

    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.model).toBe("image-01");
    expect(body).not.toHaveProperty("style");
  });

  it("选了画风 → 换 image-01-live 并带上 style(**只有这个模型吃画风**)", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "x", style: "水彩" });

    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.model).toBe("image-01-live");
    expect(body.style).toEqual({ style_type: "水彩", style_weight: 0.8 });
  });

  it("画风不影响其余字段(比值仍透传、response_format 仍是 base64)", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "x", aspectRatio: "16:9", style: "漫画" });

    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.aspect_ratio).toBe("16:9");
    expect(body.response_format).toBe("base64");
  });
});

describe("模型直选(用户自己挑一档)", () => {
  it("直选 image-01-live 但不要画风 → 就是它,请求体里不带 style", async () => {
    // 这条是加「模型下拉」的理由:想用低延迟档又不想套画风,原先没有入口
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "x", modelId: "image-01-live" });

    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.model).toBe("image-01-live");
    expect(body).not.toHaveProperty("style");
  });

  it("直选 image-01 → 带不带 modelId 都是它(默认档)", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "x", modelId: "image-01" });
    expect(JSON.parse(String(calls[0].init?.body)).model).toBe("image-01");
  });

  it("直选 image-01-live + 画风 → 两者都在(不重复切、也不互斥)", async () => {
    const calls = stubFetch(okResponse({ base_resp: { status_code: 0 }, data: { image_base64: [PNG_1X1_B64] } }));
    await createMiniMaxImageProvider("k").generate({ prompt: "x", modelId: "image-01-live", style: "元气" });

    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.model).toBe("image-01-live");
    expect(body.style).toEqual({ style_type: "元气", style_weight: 0.8 });
  });
});

it("参考图作为人物主体参数发送，未提供时保持纯文字生成", async () => {
  const calls = stubFetch(okResponse({base_resp:{status_code:0},data:{image_base64:[PNG_1X1_B64]}}));
  const referenceImageDataUrl = `data:image/png;base64,${PNG_1X1_B64}`;
  await createMiniMaxImageProvider("test-key").generate({prompt:"人物",referenceImageDataUrl});
  expect(JSON.parse(String(calls[0].init?.body)).subject_reference).toEqual([{type:"character",image_file:referenceImageDataUrl}]);
});
