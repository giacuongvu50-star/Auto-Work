import { trackGeneration } from "../media/usage/generationActivity";
/**
 * 参考收藏 Manager(reference-list-v2)
 *
 * - adapter 按平台选择（小红书 / 抖音）
 * - 拉取结果 → 写入 assets 表(source="reference")，保存标题/作者/封面 URL/互动统计
 * - 不下载缩略图或原片；没有 filePath 的参考只作为生成 prompt 的元数据
 * - collector 未注入时返回 null，不生成任何 mock / fallback 数据
 */

import type { Channel } from "@gravity/core";
import { addAsset, getActiveProfileId } from "../repo";
import { XhsReferenceAdapter } from "./adapters/xhs";
import { DouyinReferenceAdapter } from "./adapters/douyin";
import type { CollectedList, ReferenceAdapter } from "./referenceAdapter";
import type { ReferenceListCollector } from "./referenceCollector";

/**
 * Adapter factory:依赖外部注入 collector(避免 adapter 单例 + collector 单例
 * 各自维护带来的状态漂移)。
 *
 * 关键不变式:**adapter 必须按当前 `_collectorRef` 构建**,不能在模块加载时
 * 一次性冻成 fallback —— collector 由 `registerCollectionIpc` 在启动期注入,
 * 先于第一次 `listCollected` 调用,但晚于本模块求值。
 *
 * 实现:每次 `getReferenceAdapter` 看 `_collectorRef` 是否变化,变了就重建并
 * 缓存;setter 主动失效缓存,让下次 get 拿到新 collector 的 adapter。
 */
let _collectorRef: ReferenceListCollector | null = null;
const _adapterCache: Partial<
  Record<Channel, { builtFor: ReferenceListCollector | null; adapter: ReferenceAdapter }>
> = {};

export function setReferenceCollectorForAdapters(c: ReferenceListCollector): void {
  _collectorRef = c;
  // 失效缓存,使下次 getReferenceAdapter 按新 collector 重建 —— 避免
  // 之前用 fallback / 旧 collector 缓存的 adapter 被继续使用
  for (const k of Object.keys(_adapterCache) as Channel[]) {
    const entry = _adapterCache[k];
    if (entry && entry.builtFor !== c) delete _adapterCache[k];
  }
}

/** 测试用:把 collector 引用 + 缓存一并清空,让下一个测试从 fallback 重新开始。 */
export function _resetReferenceAdaptersForTests(): void {
  _collectorRef = null;
  for (const k of Object.keys(_adapterCache) as Channel[]) delete _adapterCache[k];
}

/**
 * 获取 adapter。没有 collector 时返回 null，**不返回假数据**：
 * 参考收藏必须来自真实页面，宁可明确报“插件未就绪”。
 * 同一 collector 实例内复用 adapter，collector 变更时重建。
 */
export function getReferenceAdapter(platform: Channel): ReferenceAdapter | null {
  if (!_collectorRef) return null;
  if (platform !== "xiaohongshu" && platform !== "douyin") return null;
  const cached = _adapterCache[platform];
  if (cached && cached.builtFor === _collectorRef) return cached.adapter;
  const adapter: ReferenceAdapter = platform === "xiaohongshu"
    ? new XhsReferenceAdapter(_collectorRef)
    : new DouyinReferenceAdapter(_collectorRef);
  _adapterCache[platform] = { builtFor: _collectorRef, adapter };
  return adapter;
}

/** 全平台 adapters(测试 + 调试用) */
export function listAdapters(): ReferenceAdapter[] {
  const platforms: Channel[] = ["xiaohongshu", "douyin"];
  return platforms
    .map((p) => getReferenceAdapter(p))
    .filter((a): a is ReferenceAdapter => a !== null);
}

/**
 * 把 CollectedItem 写入本地 assets 表(reference 类型)。
 *
 * 失败时 throw,callers 捕获后用 sanitizeErrorMessage 脱敏后给用户看。
 */
export const collectReferences = trackGeneration(async function collectReferences(
  platform: Channel,
  accountId: string,
  selectedIds: string[],
): Promise<{ inserted: number; skipped: number; errors: string[] }> {
  const adapter = getReferenceAdapter(platform);
  if (!adapter) {
    return { inserted: 0, skipped: 0, errors: [`${platform === "douyin" ? "抖音" : platform === "xiaohongshu" ? "小红书" : "该平台"}参考列表尚未连接，请重启 Gravity 或升级插件`] };
  }
  const profileId = await getActiveProfileId();
  if (!profileId) {
    return { inserted: 0, skipped: 0, errors: ["请先选择档案"] };
  }

  const errors: string[] = [];
  let inserted = 0;
  let skipped = 0;

  // Phase 2:listCollected 走真实 native messaging(通过 ReferenceListCollector)
  const list: CollectedList = await adapter.listCollected(accountId);
  const wantedSet = new Set(selectedIds);
  const targets = selectedIds.length > 0
    ? list.items.filter((i) => wantedSet.has(i.platformNoteId))
    : list.items;

  for (const item of targets) {
    try {
      if (await getActiveProfileId() !== profileId) throw new Error("工作空间已变化，请重新导入");
      const id = `ref_${profileId}_${platform}_${item.platformNoteId}`;
      const result = await addAsset({
        id,
        kind: "real", // 引用视频虽然是「账号拉取」,但本身是用户已主动选入库,语义是「真实参考」
        type: item.kind === "image" ? "image" : "video",
        title: item.title,
        body: item.body,
        // 网页参考没有本地视频文件，封面地址保存在来源元数据。
        channel: platform,
        tags: [item.authorName ?? "作者未填", platform],
        taskId: undefined,
        profileId,
        // 新加 source / source_meta(本批加的字段)
        source: "reference",
        sourceMeta: {
          platformNoteId: item.platformNoteId,
          platformUrl: item.platformUrl,
          authorId: item.authorId,
          authorName: item.authorName,
          thumbnailUrl: item.thumbnailUrl,
          collectedAt: item.collectedAt,
          stats: item.stats,
          styleHint: item.styleHint,
        },
        createdAt: Date.now(),
      });
      if (result?.inserted === false) skipped++;
      else inserted++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // 单条失败不阻塞其他,记 errors 数组给用户看
      errors.push(`${item.title}: ${msg}`);
      skipped++;
    }
  }
  return { inserted, skipped, errors };
});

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
