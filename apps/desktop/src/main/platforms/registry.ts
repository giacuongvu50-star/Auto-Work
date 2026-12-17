// 引力场 Gravity · 平台适配器注册表(评审 #177)
//
// Channel → Adapter class 映射。后续接入新平台时只改本文件 + 新建 channels/<name>.ts。

import type { Channel } from "@gravity/core";
import type { PlatformAdapter } from "@gravity/core/platforms/adapter";
import { XiaohongshuAdapter } from "./xiaohongshu";
import { ZhihuAdapter } from "./zhihu";
import { BilibiliAdapter } from "./bilibili";
import { DouyinAdapter } from "./douyin";

// 2026-09-18 收敛:公众号 / 视频号 / 微博 移出产品范围(docs/27 + Roadmap 决策 16),
// 三条的 stub 适配器一并删除。要恢复时:core 加回 `<channel>.ts` stub,这里加回映射。
const REGISTRY: Record<Channel, new () => PlatformAdapter> = {
  xiaohongshu: XiaohongshuAdapter,
  zhihu: ZhihuAdapter,
  bilibili: BilibiliAdapter,
  douyin: DouyinAdapter,
};

export function getAdapter(channel: Channel): PlatformAdapter {
  const Ctor = REGISTRY[channel];
  if (!Ctor) throw new Error(`未注册的渠道:${channel}`);
  return new Ctor();
}