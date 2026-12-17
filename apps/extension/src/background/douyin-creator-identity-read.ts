import { waitForDouyinCreatorId } from "./douyin-identity";

/** 在同一 Chrome 会话打开创作者首页，只接受其成功的 check/user 本人身份请求。 */
export async function readDouyinCreatorIdentity(timeoutMs = 12_000, active = false): Promise<string | null> {
  let tabId: number | undefined;
  let identity: string | null = null;
  const startedAt = Date.now();
  try {
    tabId = (await chrome.tabs.create({ url: "https://creator.douyin.com/creator-micro/home", active })).id;
    if (tabId === undefined) return null;
    identity = await waitForDouyinCreatorId(tabId, startedAt, timeoutMs);
    return identity;
  } catch { return null; }
  finally { if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {}); }
}
