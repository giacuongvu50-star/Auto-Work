import { describe, expect, it, vi } from "vitest";
import {
  createOpenAIVisionProvider,
  parseVisionLocateResult,
  visionLocatePrompt,
  type VisionLocateRequest,
} from "./vision";

const request: VisionLocateRequest = {
  target: "image-upload-entry",
  image: {
    dataUrl: "data:image/png;base64,dGVzdA==",
    width: 1280,
    height: 720,
  },
  viewport: { width: 1280, height: 720, devicePixelRatio: 1 },
};

describe("视觉定位结果解析", () => {
  it("解析干净的 JSON 与 Markdown 代码块", () => {
    expect(parseVisionLocateResult('{"found":true,"x":0.25,"y":0.6,"label":"上传图文","confidence":0.9}'))
      .toEqual({ found: true, x: 0.25, y: 0.6, label: "上传图文", confidence: 0.9 });
    expect(parseVisionLocateResult('```json\n{"found":true,"x":0.1,"y":0.2,"confidence":2}\n```'))
      .toEqual({ found: true, x: 0.1, y: 0.2, label: undefined, confidence: 1 });
  });

  it("拒绝无效坐标与非 JSON", () => {
    expect(parseVisionLocateResult('{"found":true,"x":1.2,"y":0.2}').found).toBe(false);
    expect(parseVisionLocateResult('{"found":true,"x":"a","y":0.2}').found).toBe(false);
    expect(parseVisionLocateResult("我看不到这个按钮").found).toBe(false);
    expect(parseVisionLocateResult('{"found":false,"reason":"页面没有上传入口"}'))
      .toEqual({ found: false, reason: "页面没有上传入口" });
  });
});

describe("OpenAI 兼容视觉 provider", () => {
  it("允许本机自托管模型的 http 地址", () => {
    expect(() => createOpenAIVisionProvider({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "local-vlm",
      getApiKey: async () => "local",
    })).not.toThrow();
    expect(() => createOpenAIVisionProvider({
      baseUrl: "http://vision.example/v1",
      model: "local-vlm",
      getApiKey: async () => "local",
    })).toThrow("https");
  });

  it("缺少 Key 时给出可操作的错误", async () => {
    const provider = createOpenAIVisionProvider({
      baseUrl: "https://vision.example/v1",
      model: "vision-test",
      getApiKey: async () => null,
    });
    await expect(provider.locate(request)).rejects.toThrow("GRAVITY_VISION_API_KEY");
  });

  it("把截图、目标描述和 JSON 约束发给模型，并解析坐标", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '{"found":true,"x":0.4,"y":0.7,"label":"上传图文","confidence":0.88}' } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const provider = createOpenAIVisionProvider({
      baseUrl: "https://vision.example/v1/",
      model: "vision-test",
      getApiKey: async () => "secret-key",
      fetchImpl,
    });

    await expect(provider.locate(request)).resolves.toEqual({
      found: true,
      x: 0.4,
      y: 0.7,
      label: "上传图文",
      confidence: 0.88,
    });

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://vision.example/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer secret-key");
    const body = JSON.parse(String(init.body)) as {
      model: string;
      temperature: number;
      messages: { role: string; content: unknown }[];
    };
    expect(body.model).toBe("vision-test");
    expect(body.temperature).toBe(0);
    const user = body.messages.find(message => message.role === "user");
    const parts = user?.content as { type: string; text?: string; image_url?: { url: string } }[];
    expect(parts[0]?.text).toContain("上传图文");
    expect(parts[0]?.text).toContain("截图尺寸：1280x720");
    expect(parts[1]?.image_url?.url).toBe(request.image.dataUrl);
  });

  it("HTTP 401 转成可读错误", async () => {
    const provider = createOpenAIVisionProvider({
      baseUrl: "https://vision.example/v1",
      model: "vision-test",
      getApiKey: async () => "bad-key",
      fetchImpl: vi.fn(async () => new Response("unauthorized", { status: 401 })),
    });
    await expect(provider.locate(request)).rejects.toThrow("401");
  });
});

describe("视觉定位提示词", () => {
  it("包含目标、截图尺寸与视口信息", () => {
    const prompt = visionLocatePrompt(request);
    expect(prompt).toContain("上传图文");
    expect(prompt).toContain("1280x720");
    expect(prompt).toContain("devicePixelRatio=1");
  });
});
