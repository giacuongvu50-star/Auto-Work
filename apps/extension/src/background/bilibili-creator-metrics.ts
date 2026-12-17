import type { CollectionBatch, CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';

/** 公开页先核对作者和登录者，后台再核对当前管理页 Cookie 身份及唯一 BV。 */
export async function readBilibiliCreatorMetrics(task: CollectionTask): Promise<CollectionBatch['metrics'] | null> {
  let tabId: number | undefined;
  let previous: number | undefined;
  try {
    previous = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id;
    tabId = (await chrome.tabs.create({ url: 'https://member.bilibili.com/platform/upload-manager/article?group=pubed&page=1', active: true })).id;
    if (tabId === undefined) return null;
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      try {
        const result = await chrome.tabs.sendMessage(tabId, { type: 'BILIBILI_CREATOR_METRICS', task }) as { metrics?: CollectionBatch['metrics']; error?: string };
        if (result?.error) throw new Error(result.error);
        if (result?.metrics) return result.metrics;
      } catch (error) {
        if (error instanceof Error && error.message.includes('账号不一致')) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return null;
  } finally {
    if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {});
    if (previous !== undefined) await chrome.tabs.update(previous, { active: true }).catch(() => {});
  }
}
