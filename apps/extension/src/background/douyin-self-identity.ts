import { douyinProfileUrlOf } from "../../../../packages/core/src/platforms/douyin-identity";

/** 只读核对的后备身份来源：主站本人主页响应给出的 sec_uid。 */
export async function readDouyinSelfIdentity(timeoutMs = 15_000): Promise<string | null> {
  return (await readSelfIdentity(timeoutMs, false))?.accountId ?? null;
}

export async function readDouyinSelfIdentityWithNumber(timeoutMs = 15_000): Promise<{ accountId: string; douyinNumber: string } | null> {
  const result = await readSelfIdentity(timeoutMs, true);
  return result?.douyinNumber ? { accountId: result.accountId, douyinNumber: result.douyinNumber } : null;
}

async function readSelfIdentity(timeoutMs: number, requireNumber: boolean): Promise<{ accountId: string; douyinNumber: string | null } | null> {
  let tabId: number | undefined;
  try {
    tabId = (await chrome.tabs.create({ url: "https://www.douyin.com/user/self", active: false })).id;
    if (tabId === undefined) return null;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const result = await chrome.tabs.sendMessage(tabId, { type: "DOUYIN_SELF_IDENTITY" }) as { accountId?: unknown; douyinNumber?: unknown };
        if (typeof result?.accountId === "string" && douyinProfileUrlOf(result.accountId)) {
          const douyinNumber = typeof result.douyinNumber === "string" && /^[A-Za-z0-9_.-]{5,30}$/.test(result.douyinNumber) ? result.douyinNumber : null;
          if (!requireNumber || douyinNumber) return { accountId: result.accountId, douyinNumber };
        }
      } catch { /* 内容脚本尚未注入 */ }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    return null;
  } catch { return null; }
  finally { if (tabId !== undefined) await chrome.tabs.remove(tabId).catch(() => {}); }
}
