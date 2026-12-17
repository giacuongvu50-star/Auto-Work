import type { CollectionBatch } from "../../../../packages/core/src/collection/accounts/collection";
import type { DouyinWorkDescriptor } from "../platforms/douyin-creator-metrics";

const MANAGE_URL = "https://creator.douyin.com/creator-micro/content/manage";

/** 读取同一 Chrome 会话的创作者作品列表；匹配失败时保留公开页的缺数。 */
export async function readDouyinCreatorMetrics(work: DouyinWorkDescriptor): Promise<CollectionBatch["metrics"] | null> {
  let tabId: number | undefined;
  let previousTabId: number | undefined;
  try {
    // 创作者中心在非活动标签中可能只绘制作品卡片，不填充异步指标。
    // 临时激活管理页以读取数值，完成后恢复用户原来的活动标签。
    previousTabId = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
    tabId = (await chrome.tabs.create({ url: MANAGE_URL, active: true })).id;
    if (tabId === undefined) return null;
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      try {
        const result = await chrome.tabs.sendMessage(tabId, { type: "DOUYIN_CREATOR_METRICS", work }) as { metrics?: CollectionBatch["metrics"] | null };
        if (result?.metrics) return result.metrics;
      } catch { /* 内容脚本或作品列表还没加载 */ }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    return null;
  } catch { return null; }
  finally {
    if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {});
    if (previousTabId !== undefined) await chrome.tabs.update(previousTabId, { active: true }).catch(() => {});
  }
}
