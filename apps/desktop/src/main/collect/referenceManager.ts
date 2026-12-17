/**
 * 参考视频 Manager(决策 §17 reference videos 设计)
 *
 * 协调:
 * - adapter 选择(按平台)
 * - 拉取结果 → 写入 assets 表(source="reference")
 * - 缩略图下载到本地 userData/attachments/<profileId>/<id>.jpg
 * - 写 metric_entries(可选,记录采集数据)
 *
 * Phase 1 实现状态:
 * - xhs adapter(Phase 1 stub 返 mock 数据)
 * - 写入 assets 表(本地 SQLite + 服务端 mirror)
 * - 缩略图下载 stub(暂不下载,等 Phase 2 接真实 adapter)
 */

import type { Channel } from "@gravity/core";
import { addAsset, getActiveProfileId } from "../repo";
import { XhsReferenceAdapter } from "./adapters/xhs";
import type { CollectedList, ReferenceAdapter } from "./referenceAdapter";

const ADAPTERS: Partial<Record<Channel, ReferenceAdapter>> = {
  xiaohongshu: new XhsReferenceAdapter(),
  // 知乎 / B站 后续 PR 加;Phase 1 没列,getReferenceAdapter 返 null 让 UI 不显示按钮
  // zhihu / bilibili / wechat-channel: Phase 3 再加
};

/** 获取 adapter,unknown 平台返 null(调用方决定降级到 mock / 报错) */
export function getReferenceAdapter(platform: Channel): ReferenceAdapter | null {
  return ADAPTERS[platform] ?? null;
}

/** 全平台 adapters(测试 + 调试用) */
export function listAdapters(): ReferenceAdapter[] {
  return Object.values(ADAPTERS);
}

/**
 * 把 CollectedItem 写入本地 assets 表(reference 类型)。
 *
 * 失败时 throw,callers 捕获后用 sanitizeErrorMessage 脱敏后给用户看。
 *
 * Phase 1 stub:collected 字段已包含完整 url / stats / styleHint,直接入库;
 * 缩略图下载等 Phase 2 接真实 xhs adapter 后补。
 */
export async function collectReferences(
  platform: Channel,
  accountId: string,
  selectedIds: string[],
): Promise<{ inserted: number; skipped: number; errors: string[] }> {
  const adapter = getReferenceAdapter(platform);
  if (!adapter) {
    return { inserted: 0, skipped: 0, errors: [`不支持的平台:${platform}`] };
  }
  const profileId = await getActiveProfileId();
  if (!profileId) {
    return { inserted: 0, skipped: 0, errors: ["请先选择档案"] };
  }

  const errors: string[] = [];
  let inserted = 0;
  let skipped = 0;

  // Phase 1:listCollected 返 mock + 选中的子集入库
  const list: CollectedList = await adapter.listCollected(accountId);
  const wantedSet = new Set(selectedIds);
  const targets = selectedIds.length > 0
    ? list.items.filter((i) => wantedSet.has(i.platformNoteId))
    : list.items;

  for (const item of targets) {
    try {
      const id = `ref_${platform}_${item.platformNoteId}`;
      // Phase 1:stats 写到 source_meta.stats(已包含),这里不需要单独写 metric_entries
      // Phase 2 接入真 adapter 后,可选写 metric_entries 记录采集数据
      // 直接入库(标题 + body + 平台元数据)
      // 缩略图下载 / thumbnailPath 等 Phase 2 接真实 adapter 后补
      await addAsset({
        id,
        kind: "real", // 引用视频虽然是「账号拉取」,但本身是用户已主动选入库,语义是「真实参考」
        type: "video", // 平台收藏的都是视频
        title: item.title,
        body: item.body,
        // Phase 1:本地不下载缩略图(等真 xhs adapter),留 filePath null
        filePath: undefined,
        channel: platform,
        tags: [item.authorName ?? "作者未填", platform],
        taskId: undefined,
        // profile_id = null(共享素材:跨档案可用作参考)
        // 决策 §17 reference videos:共享区设计,与 PR #294 shared badge 配套
        // 默认共享,但用户也可在 UI 改成「本档案私有」(Phase 2 加 toggle)
        profileId: undefined,
        // 新加 source / source_meta(本批加的字段)
        source: "reference",
        sourceMeta: {
          platformNoteId: item.platformNoteId,
          platformUrl: item.platformUrl,
          authorId: item.authorId,
          authorName: item.authorName,
          thumbnailPath: undefined, // Phase 2 接真 adapter 后填
          collectedAt: item.collectedAt,
          stats: item.stats,
          styleHint: item.styleHint,
        },
        createdAt: Date.now(),
      });
      inserted++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // 单条失败不阻塞其他,记 errors 数组给用户看
      errors.push(`${item.title}: ${msg}`);
      skipped++;
    }
  }
  return { inserted, skipped, errors };
}

/** 给 IPC 用的 list wrapper,统一错误处理 */
export async function listReferences(
  platform: Channel,
  accountId: string,
): Promise<CollectedList> {
  const adapter = getReferenceAdapter(platform);
  if (!adapter) {
    return { items: [], nextCursor: null };
  }
  return adapter.listCollected(accountId);
}
