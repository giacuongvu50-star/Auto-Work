import {createWanVideoProvider} from './wan';
// 引力场 Gravity · 真视频 provider 的装配(宿主侧,2026-09-23)
//
// 分工与图片一致:core 只放契约 + mock + 模型清单;要 Key、要网络的实现放这里,
// 由主进程按**模型**选。

import type { VideoModelId, VideoProvider } from "@gravity/core";
import { createMinimaxHailuoProvider, type MinimaxHailuoOptions } from "./minimaxHailuo";
import { createMinimaxVideoProvider, type MinimaxH3Options } from "./minimaxH3";

export type RealVideoProviderOptions = MinimaxH3Options & MinimaxHailuoOptions;

/**
 * 按模型选真 provider。apiKey 必传 —— 调用方先查 `getMiniMaxKey()`,
 * 没配就该走 mock 占位,不该到这里。
 *
 * **两家不是同一套接口**:H3 走 v2(HTTP 码 + 异步任务 + 直接给成片地址),
 * 海螺走 v1(200 + base_resp + file_id 换下载链接)。所以这里是 switch 而不是
 * 「一个 provider 加个 baseURL 参数」—— 差异在协议层,不在配置层。
 */
export function createRealVideoProvider(
  modelId: VideoModelId,
  apiKey: string,
  opts: RealVideoProviderOptions = {},
): VideoProvider {
  switch (modelId) {
    case 'wan3.0-video': return createWanVideoProvider(opts);
    case "MiniMax-Hailuo-2.3":
      return createMinimaxHailuoProvider(apiKey, opts);
    case "MiniMax-H3":
    default:
      return createMinimaxVideoProvider(apiKey, opts);
  }
}
