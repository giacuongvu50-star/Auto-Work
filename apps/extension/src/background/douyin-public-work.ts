import { douyinId } from "../../../../packages/core/src/collection/accounts/collection";
import { douyinProfileUrlOf } from "../../../../packages/core/src/platforms/douyin-identity";

/** 只在创作者管理页已确认同一作品「已发布」但没有链接时调用。 */
export async function readDouyinPublicWork(accountId: string, title: string, body: string, timeoutMs = 15_000): Promise<string | null> {
  const profile = douyinProfileUrlOf(accountId);
  if (!profile) return null;
  let tabId: number | undefined;
  try {
    tabId = (await chrome.tabs.create({ url: profile, active: false })).id;
    if (tabId === undefined) return null;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const result = await chrome.tabs.sendMessage(tabId, { type: "DOUYIN_PUBLIC_WORK", title, body }) as { url?: unknown };
        if (typeof result?.url === "string" && douyinId(result.url, "video")) return result.url;
      } catch { /* 主页尚未加载或内容脚本尚未注入 */ }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    return null;
  } catch { return null; }
  finally { if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {}); }
}
