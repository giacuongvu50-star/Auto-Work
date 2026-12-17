import { readDouyinAccountTab } from "./readDouyinAccount";
import { ACCOUNT_READ_VERSION, type AccountReadTask, type AccountReadResult } from "../../../../packages/core/src/collection/accounts/account-collection";
import { closeCreatorWorkspace, openCreatorWorkspace } from './creatorTab';
import { recoverXhsLogin, checkReadCancelled, type CollectionReadOptions } from './xhs-login-recovery';
import type { XhsCollectionAccess } from '../platforms/xhs-collection-access';

/** 页面加载有界等待；身份不符时等待用户处理登录，核实后恢复原任务。 */
export async function readAccountTab(task: AccountReadTask, options: CollectionReadOptions = {}): Promise<AccountReadResult> {
  if (task?.platform === "douyin" && task.protocolVersion === "account-v2") return readDouyinAccountTab(task, options);
  if (!task || task.protocolVersion !== ACCOUNT_READ_VERSION || typeof task.taskId !== "string" || !/^[a-f0-9]{24}$/.test(task.expectedAccountId)) throw new Error("账号任务不兼容，请升级 Gravity 至最新版本");
  const tab = await openCreatorWorkspace('xiaohongshu', 'home', { active: false, fresh: true });
  let recoveringLogin = false;
  let loginAttempted = false;
  try {
    let lastError = "请刷新创作者首页，使新版插件生效";
    // tabs/windows API 会在页面和 content script 就绪前返回，冷启动可能超过 6 秒。
    for (let attempt = 0; attempt < 40; attempt++) {
      checkReadCancelled(options);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const result = await Promise.race([
          chrome.tabs.sendMessage(tab.id, { type: "READ_ACCOUNT", task }) as Promise<{ result?: AccountReadResult; error?: string; access?: XhsCollectionAccess }>,
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("页面响应超时，请刷新主页后重试")), 1500); }),
        ]);
        checkReadCancelled(options);
        if (result?.access) {
          recoveringLogin = true;
          if (loginAttempted) throw new Error('登录状态再次变化，请确认目标账号后重新读取');
          loginAttempted = true;
          await recoverXhsLogin(tab, task, result.access, 'https://creator.xiaohongshu.com/new/home', options);
          recoveringLogin = false; attempt = -1;
          continue;
        }
        if (result?.result) return result.result;
        lastError = result?.error ?? lastError;
      } catch (error) { checkReadCancelled(options); if (loginAttempted && recoveringLogin) throw error; lastError = "无法连接主页内容脚本，请刷新创作者首页，使新版插件生效"; }
      finally { clearTimeout(timer); }
      if (attempt < 39) await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error(`${lastError}；请通过媒体账号中心完成登录或验证后重试`);
  } finally {
    await closeCreatorWorkspace(tab);
  }
}
