/**
 * 渠道发布抽象(27-D §7.1)
 *
 * v1 实现:MockChannelPublisher(渠道无关,默认返 ok + 假 id + fakeUrl)
 * 真 SDK 接入留后续 PR —— 2026-09-18 渠道收敛后只剩抖音一条官方 API 路线
 * (docs/27 + Roadmap 决策 16),抖音在备案下来前走 CDP 兜底(沿 M2 小红书路径)。
 * 微信系与微博的 adapter 随渠道一起移出范围,渠道恢复时按本接口补即可。
 *
 * ChannelPublisher 接口稳定 — 各渠道 adapter 都实现此接口,上层 business code 不变
 */

import type { Channel } from "@/lib/db/tenantSchema";

export interface PublishPayload {
  title?: string;
  body: string;
  images?: string[];
  video?: { url: string; cover?: string; durationSec: number };
  publishMode: "now" | "scheduled";
  scheduledAt?: number;
  meta?: Record<string, unknown>;
}

export interface PublishResult {
  ok: boolean;
  platformContentId?: string;
  platformUrl?: string;
  errorCode?: string;
  errorMessage?: string;
  dedupeKey: string;
}

export interface ChannelPublisher {
  readonly channel: Channel;
  publish(accountId: string, payload: PublishPayload): Promise<PublishResult>;
  validate(payload: PublishPayload): Promise<{ ok: boolean; reason?: string }>;
}

/**
 * Mock publisher:任意渠道都返 ok,真接 SDK 时换具体 adapter
 * 验签暂跳过(真接 SDK 时加 validate 走各平台签名规范)
 */
export class MockChannelPublisher implements ChannelPublisher {
  constructor(public readonly channel: Channel) {}
  async publish(_accountId: string, payload: PublishPayload): Promise<PublishResult> {
    // mock 模拟一个成功结果(后续接 SDK 时换实现)
    const platformContentId = `mock_${this.channel}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return {
      ok: true,
      platformContentId,
      platformUrl: `https://example.com/${this.channel}/${platformContentId}`,
      dedupeKey: `pub_${this.channel}_${payload.publishMode}_${Date.now()}`,
    };
  }
  async validate(_payload: PublishPayload): Promise<{ ok: boolean; reason?: string }> {
    return { ok: true };
  }
}

/** publisher 工厂(当前全部 mock,真接 SDK 时换具体实现) */
export function getPublisher(channel: Channel): ChannelPublisher {
  return new MockChannelPublisher(channel);
}
