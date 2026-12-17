import type { XhsCollectionAccess } from '../platforms/xhs-collection-access';
import type { CreatorWorkspace } from './creatorTab';
import type { CollectionReadOptions } from './collection-read-options';
export type { CollectionReadOptions } from './collection-read-options';
let recovering = false;
export function checkReadCancelled(options: CollectionReadOptions) {
  if (options.signal?.aborted) throw new Error('读取已取消');
}

/** 只等待用户在官方页面处理登录，不退出账号、不刷新二维码。 */
export async function recoverXhsLogin(tab: CreatorWorkspace, task: { expectedAccountId: string; accountName?: string }, access: XhsCollectionAccess, targetUrl: string, options: CollectionReadOptions = {}) {
  checkReadCancelled(options);
  if (recovering) throw new Error('另一个小红书读取任务正在等待切换账号，请完成或取消后重试');
  recovering = true;
  try {
    const target = task.accountName || task.expectedAccountId;
    const message = access.kind === 'mismatch'
      ? `本次要读取「${target}」，当前小红书登录账号不同。请在已打开的窗口切换账号，确认后自动继续读取。`
      : `请在已打开的小红书窗口使用「${target}」完成登录或验证，确认后自动继续读取。`;
    options.progress?.('waiting_login', message);
    const info = await chrome.tabs.get(tab.id);
    const windowId = tab.temporaryWindowId ?? info.windowId;
    if (windowId !== undefined) await chrome.windows.update(windowId, { state: 'normal', focused: true });
    await chrome.tabs.update(tab.id, { active: true });
    const until = Date.now() + 5 * 60_000;
    while (Date.now() < until) {
      checkReadCancelled(options);
      // 页面被用户关闭时立即结束；导航中的内容脚本断开可重试。
      await chrome.tabs.get(tab.id);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let ready = false;
      try {
        const result = await Promise.race([
          chrome.tabs.sendMessage(tab.id, { type: 'XHS_COLLECTION_LOGIN', expectedAccountId: task.expectedAccountId, accountName: target }) as Promise<{ ready?: boolean }>,
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('页面切换中')), 1500); }),
        ]);
        ready = result?.ready === true;
      } catch { /* 导航过程中内容脚本暂时不可用，等待下一次探测。 */ }
      finally { clearTimeout(timer); }
      checkReadCancelled(options);
      if (ready) {
        await chrome.tabs.update(tab.id, { url: targetUrl, active: true });
        checkReadCancelled(options);
        options.progress?.('collecting', '已确认目标账号，正在继续读取原任务');
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new Error('等待账号登录超时，读取任务已停止；完成登录后请重新读取');
  } finally {
    await chrome.tabs.sendMessage(tab.id, { type: 'XHS_COLLECTION_LOGIN_END' }).catch(() => {});
    recovering = false;
  }
}
