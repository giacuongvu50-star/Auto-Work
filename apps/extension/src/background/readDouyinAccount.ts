import { validateAccountReadResult, type AccountReadResult, type AccountReadTask } from '../../../../packages/core/src/collection/accounts/account-collection';
import { PLATFORM_ID_PATTERNS } from '../../../../packages/core/src/collection/accounts/collection';
import { checkReadCancelled } from './xhs-login-recovery';
import type { CollectionReadOptions } from './collection-read-options';

/** 正式插件任务：使用已配对浏览器的登录态，只读本人主页。 */
export async function readDouyinAccountTab(task: AccountReadTask, options: CollectionReadOptions = {}): Promise<AccountReadResult> {
  if (task.protocolVersion !== 'account-v2' || task.platform !== 'douyin' || !PLATFORM_ID_PATTERNS.douyin.account.test(task.expectedAccountId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(task.taskId)) throw new Error('抖音账号任务不合法');
  checkReadCancelled(options);
  const tab = await chrome.tabs.create({ url: 'https://www.douyin.com/user/self', active: false });
  if (tab.id === undefined) throw new Error('无法打开抖音本人主页');
  let lastError = '抖音本人主页尚未加载，请完成登录或验证后重试';
  try {
    options.progress?.('collecting', '正在读取抖音本人账号统计');
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      checkReadCancelled(options);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await Promise.race([
          chrome.tabs.sendMessage(tab.id, { type: 'READ_ACCOUNT', task }) as Promise<{ result?: unknown; error?: string }>,
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('抖音主页响应超时')), 1500); }),
        ]);
        checkReadCancelled(options);
        if (response?.result) {
          const result = validateAccountReadResult(response.result);
          if (result.protocolVersion !== task.protocolVersion || result.platform !== task.platform || result.taskId !== task.taskId || result.loggedAccountId !== task.expectedAccountId || result.sourceAccountId !== task.expectedAccountId) throw new Error('抖音账号读取结果与任务不一致');
          return result;
        }
        if (response?.error) lastError = response.error;
      } catch (error) {
        checkReadCancelled(options);
        const message = error instanceof Error ? error.message : '抖音主页连接失败';
        if (/不一致|不合法|格式|字段|原文/.test(message)) throw error;
        lastError = message;
      } finally { clearTimeout(timer); }
      if (/不一致/.test(lastError)) throw new Error(lastError);
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error(lastError);
  } catch (error) {
    if (!options.signal?.aborted) {
      throw new Error(`${error instanceof Error ? error.message : '抖音账号读取失败'}；请通过媒体账号中心核对登录后再次刷新`);
    }
    throw error;
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}
