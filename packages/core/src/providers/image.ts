/**
 * Image Provider 抽象(评审 #XXX)。
 *
 * 沿用 LLM provider 形态(createLLMProvider 注册表 + mock 默认回落),
 * 让 image 生成链路有清晰的 provider 边界:
 *   - core 不读环境变量、不碰密钥存储
 *   - 宿主(桌面主进程)负责选哪个 provider(mock / 真 BYOK)
 *   - 真 BYOK provider(Hailuo image / OpenAI DALL-E / Stability)后续按
 *     同样形态接入即可,UI 端零改动
 *
 * 本文件只放 mock provider 占位实现(1x1 红色 PNG = 96 bytes,base64 写死),
 * 让 ContentWorkshop 端到端能 dogfood 起来,真接入等上游 PR 合 main 后
 * 由独立 commit 替换 `createImageProvider` 内部。
 */

import type { ImageModelId } from "../types";

export type ImageAspectRatio = "1:1" | "3:4" | "4:3" | "16:9" | "9:16";

/** 画风(用户可自选)。**只有支持画风的模型能吃它** —— MiniMax 那边是 image-01-live;
 *  不支持的 provider 忽略该字段即可,不要因此报错。 */
export type ImageStyle = "漫画" | "元气" | "中世纪" | "水彩";
export const IMAGE_STYLES: ImageStyle[] = ["漫画", "元气", "中世纪", "水彩"];

/** 可选模型(用户可直选)。
 *
 *  这份清单是三方共用的契约:UI 渲染下拉、ipc 做白名单、provider 选请求体里的 `model`。
 *  放在 core 而非主进程,是因为渲染层也要读它 —— 渲染层只有 `@gravity/core` 这一条共用的路
 *  (硬性约束:模型逻辑只允许出现在 core/providers 与 core/prompts)。
 *
 *  image-01 支持自定义尺寸，image-01-live 支持指定画风。
 *
 *  id 的**类型**来自 `types.ts` 的 `ImageModelId`(配额表按它建索引,所以只能有一处定义);
 *  这里只列其中真的可选的那几档 —— 清单是子集,不是副本。 */
export interface ImageModelInfo {
  id: ImageModelId;
  displayName: string;
  /** 吃不吃 `style` —— UI 据此决定画风选项的可用性,ipc 据此拒绝自相矛盾的组合 */
  supportsStyle: boolean;
  /** 下拉下面那行小字,说清这一档适合什么时候用 */
  note: string;
}

export const IMAGE_MODELS: ImageModelInfo[] = [
  {
    id: "image-01",
    displayName: "通用写实",
    supportsStyle: false,
    note: "适合产品和场景照片，支持自定义尺寸。",
  },
  {
    id: "image-01-live",
    displayName: "风格插画",
    supportsStyle: true,
    note: "适合插画创作，支持漫画、元气、中世纪、水彩等画风。",
  },
];

export const IMAGE_MODEL_DEFAULT: ImageModelId = "image-01";
/** 画风只有它认 —— 选了画风就必然切到它,别在别处再写一遍这个字面量 */
export const IMAGE_MODEL_STYLED: ImageModelId = "image-01-live";

/** 认不认识的模型 → 能不能选画风。ipc 的白名单与 UI 的可用性判断共用这一个函数 */
export function imageModelSupportsStyle(id: string): boolean {
  return IMAGE_MODELS.some((m) => m.id === id && m.supportsStyle);
}

/** 白名单:把外部传进来的字符串收成 `ImageModelId`,不认识给 undefined(调用方据此报错) */
export function toImageModelId(id: string | undefined): ImageModelId | undefined {
  return IMAGE_MODELS.find((m) => m.id === id)?.id;
}

/**
 * 真正会用的那一档 —— **provider 与「记用量」都按它算,别各写一遍**。
 *
 * 规则:给了画风就以画风为准(只有 `IMAGE_MODEL_STYLED` 认 style,否则画风会被平台静默
 * 忽略);没给画风就用用户选的那档,没选则用默认档。
 *
 * (「显式选 image-01 + 又带画风」这种自相矛盾的组合由 ipc 在更早的地方拦掉,到这里
 * 不会被当成错误处理 —— 这里只回答「最后用的是哪一档」。)
 */
export function resolveImageModel(
  modelId: ImageModelId | undefined,
  style: ImageStyle | undefined,
): ImageModelId {
  return style ? IMAGE_MODEL_STYLED : (modelId ?? IMAGE_MODEL_DEFAULT);
}

/** 图像描述的长度上限 —— 取各家里最严的那条(MiniMax 官方 1500 字符),
 *  在进 provider 之前拦掉,免得白花一次调用换来一个含糊的 2013。 */
export const IMAGE_PROMPT_MAX = 1500;

export interface ImageGenerateRequest {
  quality?: "quick" | "standard";
  prompt: string;
  /** Optional user-selected portrait reference, encoded by the desktop host. */
  referenceImageDataUrl?: string;
  /** 用哪一档;不传 = `IMAGE_MODEL_DEFAULT`。给了 `style` 时以画风为准(见下) */
  modelId?: ImageModelId;
  aspectRatio?: ImageAspectRatio;
  /** 画风。**只有 image-01-live 吃它**,给了它就等于要求那一档 —— provider 据此切模型;
   *  「显式选 image-01 + 画风」这种自相矛盾的组合由 ipc 在更早的地方拦掉。 */
  style?: ImageStyle;
}

export interface ImageGenerateResult {
  /** 图像原始字节(PNG / JPEG) */
  buffer: Uint8Array;
  /** MIME type("image/png" / "image/jpeg"),renderer 端 src 拼接 + file 扩展名用 */
  mimeType: "image/png" | "image/jpeg";
  /** 回传 prompt,供调用方写入 contents.variants[].body */
  prompt: string;
}

export interface ImageProvider {
  readonly name: string;
  generate(req: ImageGenerateRequest): Promise<ImageGenerateResult>;
}

/** 1x1 红色 PNG(96 bytes)。mock 链路占位用,UI 显示一个红方块足以验证端到端。
 *  base64 字符串经 atob(标准 Web API,Node 16+ / 浏览器都支持)解码为 67 字节。 */
const MOCK_1X1_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
const MOCK_1X1_PNG: Uint8Array = Uint8Array.from(atob(MOCK_1X1_PNG_B64), (c) => c.charCodeAt(0));

/** mock provider:固定 1x1 PNG + 200ms latency(让 UI 进度反馈真实,避免「按了立刻出」看不出链路跑通) */
export function createMockImageProvider(): ImageProvider {
  return {
    name: "mock",
    async generate(_req: ImageGenerateRequest): Promise<ImageGenerateResult> {
      await new Promise((r) => setTimeout(r, 200));
      return { buffer: MOCK_1X1_PNG, mimeType: "image/png", prompt: _req.prompt };
    },
  };
}

/** Provider 注册表:未知名称一律回落 mock(同 createLLMProvider 模式) */
export function createImageProvider(name: string): ImageProvider {
  switch (name) {
    case "mock":
    default:
      return createMockImageProvider();
  }
}
