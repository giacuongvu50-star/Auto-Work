/**
 * 小红书收藏 Adapter(reference-list-v2)
 *
 * 通过 ReferenceListCollector 让插件读取本人「我的收藏」页；desktop 不持有 Cookie。
 * 与抖音 adapter 共用传输，平台差异（页面、id、登录身份）都在插件侧消化。
 */

import type { Channel } from "@gravity/core";
import type { ReferenceAdapter, CollectedList, ListOptions } from "../referenceAdapter";
import type { ReferenceListCollector } from "../referenceCollector";

export class XhsReferenceAdapter implements ReferenceAdapter {
  readonly platform: Channel = "xiaohongshu";

  constructor(private readonly collector: ReferenceListCollector) {}

  /** healthcheck 借 list({limit: 1}) 试探一下 collector 通道;Phase 2 直接走 native messaging。 */
  async healthcheck(accountId: string): Promise<{ ok: boolean; reason?: string }> {
    if (!accountId) return { ok: false, reason: "需要 accountId" };
    const status = this.collector.status();
    if (!status.referenceListSupported) return { ok: false, reason: "插件不支持参考收藏读取" };
    if (!status.referenceListPlatforms.includes("xiaohongshu")) return { ok: false, reason: "插件暂不支持小红书收藏" };
    return { ok: true };
  }

  async listCollected(accountId: string, opts?: ListOptions): Promise<CollectedList> {
    const result = await this.collector.list("xiaohongshu", accountId, {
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

  /** 单个 note 详情：当前只在列表结果里查，避免额外打开平台页面。 */
  async getDetail(accountId: string, noteId: string): Promise<CollectedList["items"][number] | null> {
    const list = await this.listCollected(accountId, { limit: 50 });
    return list.items.find((i) => i.platformNoteId === noteId) ?? null;
  }
}
