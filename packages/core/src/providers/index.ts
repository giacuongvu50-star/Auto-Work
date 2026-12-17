import { createDeepSeekProvider } from "./deepseek";
import { createMockProvider } from "./mock";
import { createProxyProvider } from "./proxy";
import type { LLMProvider, LLMProviderDeps } from "./types";
import {
  createImageProvider,
  createMockImageProvider,
  IMAGE_MODEL_DEFAULT,
  IMAGE_MODEL_STYLED,
  IMAGE_MODELS,
  IMAGE_PROMPT_MAX,
  IMAGE_STYLES,
  imageModelSupportsStyle,
  resolveImageModel,
  toImageModelId,
} from "./image";
import {
  createMockVideoProvider,
  createVideoProvider,
  defaultVideoDuration,
  isVideoDurationValid,
  isVideoResolutionValid,
  resolveVideoModel,
  toVideoModelId,
  VIDEO_DEFAULT_RESOLUTION,
  VIDEO_MODEL_DEFAULT,
  VIDEO_MODELS,
  videoDurations,
  videoModelOf,
  isH3Model,
  videoResolutions,
} from "./video";

export type ProviderName = "deepseek" | "mock" | "proxy";

/** Provider 注册表:未知名称一律回落 mock */
export function createLLMProvider(name: string, deps: LLMProviderDeps): LLMProvider {
  switch (name) {
    case "deepseek":
      return createDeepSeekProvider(deps);
    case "proxy":
      return createProxyProvider(deps);
    case "mock":
    default:
      return createMockProvider();
  }
}

export * from "./types";
export * from "./efficiency";
export { createDeepSeekProvider } from "./deepseek";
export { createMockProvider } from "./mock";
export { createProxyProvider, ProxyUnavailableError } from "./proxy";
export {
  createImageProvider,
  createMockImageProvider,
  IMAGE_MODEL_DEFAULT,
  IMAGE_MODEL_STYLED,
  IMAGE_MODELS,
  IMAGE_PROMPT_MAX,
  IMAGE_STYLES,
  imageModelSupportsStyle,
  resolveImageModel,
  toImageModelId,
};
// 注意:本 barrel 是「先 import 再 export」的写法 —— **往下面 export 块里加名字,必须同时
// 加进上面的 import 块**。漏了不会报错,而是运行时静默拿到 undefined(2026-09-22 踩过:
// IMAGE_MODEL_DEFAULT 只写进 export 块,模型 id 一路传成 undefined、请求体里干脆没有
// model 字段,测试只看到「少了个键」)。typecheck 与构建都拦不住这种,改完跑测试。
//
// `ImageModelId` 也**不在这里再导出一次**:它定义在 types.ts,由 index.ts 的 `export *` 转出。
export type {
  ImageProvider,
  ImageGenerateRequest,
  ImageGenerateResult,
  ImageAspectRatio,
  ImageStyle,
  ImageModelInfo,
} from "./image";
export {
  createOpenAIVisionProvider,
  parseVisionLocateResult,
  visionContentText,
  visionLocatePrompt,
  VISION_SYSTEM_PROMPT,
} from "./vision";
export type {
  VisionProvider,
  VisionProviderDeps,
  VisionLocateRequest,
  VisionLocateResult,
  VisionTarget,
  VisionImage,
  VisionViewport,
} from "./vision";
export {
  createMockVideoProvider,
  createVideoProvider,
  defaultVideoDuration,
  isVideoDurationValid,
  isVideoResolutionValid,
  resolveVideoModel,
  toVideoModelId,
  VIDEO_DEFAULT_RESOLUTION,
  VIDEO_MODEL_DEFAULT,
  VIDEO_MODELS,
  videoDurations,
  videoModelOf,
  isH3Model,
  videoResolutions,
};
export type {
  VideoProvider,
  VideoGenerateRequest,
  VideoGenerateResult,
  VideoProgress,
  VideoModelId,
  VideoModelInfo,
  VideoPreset,
  VideoDurations,
  VideoResolution,
} from "./video";

