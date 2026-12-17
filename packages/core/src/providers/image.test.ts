import { describe, expect, it } from "vitest";
import {
  createImageProvider,
  createMockImageProvider,
  IMAGE_MODEL_DEFAULT,
  IMAGE_MODEL_STYLED,
  IMAGE_MODELS,
  imageModelSupportsStyle,
  resolveImageModel,
  toImageModelId,
} from "./image";

/**
 * §3 段(评审 #XXX):image mock provider 门禁测试。
 *
 * 覆盖:provider 名字 / 返 buffer 非空 / mimeType 固定 / 模拟 latency 真实存在
 * (200ms 左右,不能 < 50ms 也别 > 1s,避免 dogfooding 看不到 loading 反馈)。
 */

describe("createMockImageProvider(评审 #XXX — image mock 链路)", () => {
  it("name = 'mock'", () => {
    const p = createMockImageProvider();
    expect(p.name).toBe("mock");
  });

  it("generate 返非空 Uint8Array buffer + mimeType=image/png", async () => {
    const p = createMockImageProvider();
    const res = await p.generate({ prompt: "test prompt" });
    expect(res.buffer).toBeInstanceOf(Uint8Array);
    expect(res.buffer.byteLength).toBeGreaterThan(0);
    expect(res.mimeType).toBe("image/png");
    // PNG magic bytes 89 50 4E 47 0D 0A 1A 0A
    expect(Array.from(res.buffer.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  it("回传 prompt 字段(供 contents.variants[].body 写入)", async () => {
    const p = createMockImageProvider();
    const res = await p.generate({ prompt: "a cat sitting on a chair" });
    expect(res.prompt).toBe("a cat sitting on a chair");
  });

  it("模拟 200ms latency(dogfooding 进度反馈真实,不至于看不见 loading)", async () => {
    const p = createMockImageProvider();
    const t0 = Date.now();
    await p.generate({ prompt: "x" });
    const dt = Date.now() - t0;
    expect(dt).toBeGreaterThanOrEqual(180);
    expect(dt).toBeLessThan(1000);
  });
});

/**
 * 模型清单(2026-09-22:图片模型改成用户可直选)。
 *
 * 这份清单是三方共用的契约 —— 面板渲染下拉、ipc 做白名单、provider 选请求体里的 model。
 * 断言的是**关系**而不是字面量:哪天加第三档,这些用例仍然成立。
 */
describe("IMAGE_MODELS(UI 与主进程共用的契约)", () => {
  it("吃画风的只有 IMAGE_MODEL_STYLED 那一档 —— 别处都按它判", () => {
    expect(IMAGE_MODELS.filter((m) => m.supportsStyle).map((m) => m.id)).toEqual([IMAGE_MODEL_STYLED]);
  });

  it("默认档在不吃画风的那边(默认进来就没有该联动的画风值)", () => {
    expect(imageModelSupportsStyle(IMAGE_MODEL_DEFAULT)).toBe(false);
    expect(imageModelSupportsStyle(IMAGE_MODEL_STYLED)).toBe(true);
    expect(imageModelSupportsStyle("sora")).toBe(false); // 不认识的模型当然也不吃
  });

  it("toImageModelId:白名单外一律收成 undefined(不认识的模型不会被拼进请求体)", () => {
    expect(toImageModelId("image-01")).toBe("image-01");
    expect(toImageModelId("image-01-live")).toBe("image-01-live");
    expect(toImageModelId("sora")).toBeUndefined();
    expect(toImageModelId(undefined)).toBeUndefined();
  });

  it("每档都有给用户看的名字与说明(下拉直接渲染它们,空字符串会渲染成一片空白)", () => {
    for (const m of IMAGE_MODELS) {
      expect(m.displayName.length).toBeGreaterThan(0);
      expect(m.note.length).toBeGreaterThan(0);
    }
  });
});

/**
 * 「最后用的是哪一档」是**一处规则、两处用**:provider 拿它拼请求体,ipc 拿它记用量。
 * 各写一遍的话会出现「按 image-01 记账、实际用 image-01-live 生成」这种对不上的账 ——
 * 而账目对不上时,额度闸门就是错的。所以这里把它钉死。
 */
describe("resolveImageModel(provider 与记账共用的那一处规则)", () => {
  it("没给模型也没给画风 → 默认档", () => {
    expect(resolveImageModel(undefined, undefined)).toBe(IMAGE_MODEL_DEFAULT);
  });

  it("用户直选的那档原样生效", () => {
    expect(resolveImageModel("image-01-live", undefined)).toBe("image-01-live");
    expect(resolveImageModel("image-01", undefined)).toBe("image-01");
  });

  it("**给了画风就必须是吃画风的那档** —— 否则画风会被平台静默忽略", () => {
    expect(resolveImageModel("image-01", "漫画")).toBe(IMAGE_MODEL_STYLED);
    expect(resolveImageModel(undefined, "水彩")).toBe(IMAGE_MODEL_STYLED);
    expect(resolveImageModel("image-01-live", "元气")).toBe("image-01-live");
  });
});

describe("createImageProvider(注册表 — 评审 #XXX)", () => {
  it("name='mock' → 返 mock 实例", () => {
    const p = createImageProvider("mock");
    expect(p.name).toBe("mock");
  });

  it("未知 name → 回落 mock", () => {
    const p = createImageProvider("byok-not-yet-implemented");
    expect(p.name).toBe("mock");
  });
});
