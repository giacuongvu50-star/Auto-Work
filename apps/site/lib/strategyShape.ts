import type { CadenceItem, Channel } from "@gravity/core";
import { isKnownChannel, pruneStaleCadence, pruneStaleChannels } from "@gravity/core";

/**
 * 存量数据的渠道清洗(读取路径)。
 *
 * 背景:渠道从 `CHANNELS` 枚举移除后,之前落库的策略 / 计划里仍留着已删渠道 id
 * (2026-09-18 收敛时就是这样,老策略的 channelPriority 里还留着 gongzhonghao)。
 * 服务端把整份策略以 jsonb 存在 `strategies.data`,按原样读出来,前端用
 * `CHANNEL_LABELS[x]` 取标签取不到 → 渲染成空行。
 *
 * 这里只清洗**读回来的对象**,库里的原始行不动 —— 路线恢复或需要追溯时数据还在。
 */

/** 剔除策略里已下线的渠道(不补默认值:读取路径不伪造用户没选过的渠道) */
export function pruneStrategyChannels<T extends { channelPriority: Channel[]; cadence: CadenceItem[] }>(
  strategy: T,
): T {
  return {
    ...strategy,
    channelPriority: pruneStaleChannels(strategy.channelPriority),
    cadence: pruneStaleCadence(strategy.cadence),
  };
}

/** 剔除计划里已下线渠道的任务(那些渠道没有适配器 / 发布入口 / 合规表,留着也点不动) */
export function keepKnownChannelTasks<T extends { channel: string }>(tasks: T[]): T[] {
  return tasks.filter((t) => isKnownChannel(t.channel));
}
