// 引力场 Gravity · `video:generate` 的入参校验(2026-09-23)
//
// 抽成独立模块是为了**能单测**:ipc.ts 里的 handler 是内联闭包(没有测试台),
// 而「模型 / 分辨率 / 时长」这三个白名单校验恰恰是最该被钉住的部分 ——
// 放行一个越界值,平台会以参数错误回来,用户看到的是一句平台腔的英文。

import {
  defaultVideoDuration,
  isVideoDurationValid,
  isVideoResolutionValid,
  toVideoModelId,
  VIDEO_DEFAULT_RESOLUTION,
  VIDEO_MODEL_DEFAULT,
  videoDurations,
  videoModelOf,
  videoResolutions,
  type VideoModelId,
  type VideoResolution,
} from "@gravity/core";

export interface VideoRequestInput {
  prompt?: string;
  audio?: boolean;
  modelId?: string;
  resolution?: string;
  duration?: number;
  ratio?: string;
}

export type VideoRequestCheck =
  | { ok: true; modelId: VideoModelId; resolution: VideoResolution; duration: number; audio?: boolean; ratio?: "16:9" | "9:16" }
  | { ok: false; error: string };

/** 可选值讲成人话:区间说「4~15 秒」,离散档列出来(Hailuo 的 6 / 10) */
function describeDurations(modelId: VideoModelId, resolution: string): string {
  const options = videoDurations(modelId, resolution);
  if (options.length === 0) return "";
  const consecutive = options.every((n, i) => i === 0 || n === options[i - 1]! + 1);
  return consecutive && options.length > 2
    ? `${options[0]}~${options[options.length - 1]} 秒`
    : `${options.join(" / ")} 秒`;
}

/**
 * 校验并补默认值。不认识的值一律**报错而不是静默降级** ——
 * 静默降级会让用户以为「我选的是 1080P」,结果拿到 768P。
 */
export function checkVideoRequest(payload: VideoRequestInput | undefined): VideoRequestCheck {
  if (!payload?.prompt?.trim()) return { ok: false, error: "prompt 不能为空" };

  const modelId = toVideoModelId(payload.modelId);
  if (payload.modelId && !modelId) return { ok: false, error: `不认识的视频模型:${payload.modelId}` };
  const model = videoModelOf(modelId ?? VIDEO_MODEL_DEFAULT);

  if (payload.audio !== undefined && (typeof payload.audio !== "boolean" || model.id === "MiniMax-Hailuo-2.3")) return { ok: false, error: "音频开关仅支持 H3 系列和 Wan，且必须为布尔值" };

  const resolution = (payload.resolution ?? videoResolutions(model.id)[0] ?? VIDEO_DEFAULT_RESOLUTION) as VideoResolution;
  if (payload.resolution && !isVideoResolutionValid(model.id, payload.resolution)) {
    return {
      ok: false,
      error: `${model.displayName} 不支持 ${payload.resolution} 分辨率(可选:${videoResolutions(model.id).join(" / ")})`,
    };
  }

  // **时长与分辨率要一起判**:海螺 2.3 的 1080P 只吃 6 秒 —— 单看时长会放行非法组合
  const duration = payload.duration ?? defaultVideoDuration(model.id, resolution);
  if (payload.duration !== undefined && !isVideoDurationValid(model.id, resolution, duration)) {
    return {
      ok: false,
      error: `${model.displayName} 在 ${resolution} 下的时长只能是 ${describeDurations(model.id, resolution)}(收到 ${payload.duration})`,
    };
  }

  if (payload.ratio !== undefined && payload.ratio !== "16:9" && payload.ratio !== "9:16")
    return { ok: false, error: "视频画幅只支持 16:9 或 9:16" };
  if (payload.ratio && model.id === "MiniMax-Hailuo-2.3")
    return { ok: false, error: `${model.displayName} 当前接口不能指定画幅；抖音竖屏请选择 MiniMax H3` };
  if (model.id === "MiniMax-Hailuo-2.3" && /9\s*[:：]\s*16|竖屏/.test(payload.prompt))
    return { ok: false, error: "海螺 2.3 当前接口不能指定 9:16 竖屏；请修改提示词或选择 MiniMax H3" };

  return { ok: true, modelId: model.id, resolution, duration, ...(payload.audio !== undefined ? { audio: payload.audio } : {}), ...(payload.ratio ? { ratio: payload.ratio } : {}) };
}
