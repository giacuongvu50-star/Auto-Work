import type { Channel } from "@gravity/core";
import type { ReferenceAdapter, CollectedList, ListOptions } from "../referenceAdapter";
import type { ReferenceListCollector } from "../referenceCollector";

/** 抖音收藏读取：与小红书共用 reference-list-v2 传输，平台差异在插件侧消化。 */
export class DouyinReferenceAdapter implements ReferenceAdapter {
  readonly platform: Channel = "douyin";

  constructor(private readonly collector: ReferenceListCollector) {}

  async healthcheck(accountId: string): Promise<{ ok: boolean; reason?: string }> {
    if (!accountId) return { ok: false, reason: "需要 accountId" };
    const status = this.collector.status();
    if (!status.referenceListSupported) return { ok: false, reason: "插件不支持参考收藏读取" };
    if (!status.referenceListPlatforms.includes("douyin")) return { ok: false, reason: "插件暂不支持抖音收藏" };
    return { ok: true };
  }

  async listCollected(accountId: string, opts?: ListOptions): Promise<CollectedList> {
    const result = await this.collector.list("douyin", accountId, {
      limit: opts?.limit,
      cursor: opts?.cursor,
    });
    return {
      items: result.items.map(item => {
        const { likes, collects, comments, ...rest } = item;
        const stats = {
          ...(likes !== undefined ? { likes } : {}),
          ...(collects !== undefined ? { collects } : {}),
          ...(comments !== undefined ? { comments } : {}),
        };
        return { ...rest, ...(Object.keys(stats).length ? { stats } : {}) };
      }),
      nextCursor: result.nextCursor,
    };
  }

  async getDetail(accountId: string, noteId: string): Promise<CollectedList["items"][number] | null> {
    const list = await this.listCollected(accountId, { limit: 50 });
    return list.items.find(item => item.platformNoteId === noteId) ?? null;
  }
}
