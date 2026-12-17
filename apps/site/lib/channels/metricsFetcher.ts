import type { Channel } from "@/lib/db/tenantSchema";

/**
 * 渠道数据回读抽象(27-D §8.2)
 *
 * v1 实现:MockMetricsFetcher — 任意渠道都返 mock 数据
 * 真接 SDK 时各渠道自行实现回读频率(抖音为小时级;微信系与微博随渠道
 * 移出范围,见 docs/27)
 */

export interface ContentMetrics {
  platformContentId: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  /** 完成率,仅视频 */
  completionRate?: number;
  capturedAt: number;
}

export interface AccountSnapshot {
  followers: number;
  following: number;
  contentCount: number;
  totalEngagement: number;
  capturedAt: number;
}

export interface MetricsFetcher {
  readonly channel: Channel;
  fetchContentMetrics(accountId: string, platformContentId: string): Promise<ContentMetrics>;
  fetchAccountSnapshot(accountId: string): Promise<AccountSnapshot>;
}

export class MockMetricsFetcher implements MetricsFetcher {
  constructor(public readonly channel: Channel) {}
  async fetchContentMetrics(_accountId: string, platformContentId: string): Promise<ContentMetrics> {
    return {
      platformContentId,
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      capturedAt: Date.now(),
    };
  }
  async fetchAccountSnapshot(_accountId: string): Promise<AccountSnapshot> {
    return {
      followers: 0,
      following: 0,
      contentCount: 0,
      totalEngagement: 0,
      capturedAt: Date.now(),
    };
  }
}

export function getMetricsFetcher(channel: Channel): MetricsFetcher {
  return new MockMetricsFetcher(channel);
}
