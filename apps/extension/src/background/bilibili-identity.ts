/** 投稿身份只从当前浏览器会话取；Cookie 值始终留在扩展后台。 */
export const BILIBILI_UPLOAD_URL = "https://member.bilibili.com/platform/upload/video/frame";

type UploadSender = { id?: string; url?: string; tab?: { id?: number } };
type CookieStore = { id: string; tabIds: number[] };
type Cookie = { name: string; value: string };
type CookiesApi = {
  getAllCookieStores(): Promise<CookieStore[]>;
  getAll(details: { url: string; storeId: string }): Promise<Cookie[]>;
};

export function isBilibiliUploadSender(sender: UploadSender, extensionId: string): boolean {
  if (sender.id !== extensionId || !sender.url || !Number.isInteger(sender.tab?.id) || (sender.tab?.id ?? -1) < 0) return false;
  try {
    const url = new URL(sender.url);
    return (url.origin === "https://member.bilibili.com" &&
      ["/platform/upload/video/frame", "/platform/upload-manager/article"].includes(url.pathname.replace(/\/$/, ""))) ||
      (url.origin === "https://www.bilibili.com" && /^\/video\/BV[0-9A-Za-z]{10}\/?$/.test(url.pathname));
  } catch { return false; }
}

export function bilibiliMidFromCookies(cookies: readonly Cookie[]): string | null {
  const ids = cookies.filter(cookie => cookie.name === "DedeUserID").map(cookie => cookie.value);
  const mids = new Set(ids);
  const session = cookies.some(cookie => cookie.name === "SESSDATA" && cookie.value.length > 0);
  return session && ids.length > 0 && ids.every(id => /^\d{1,20}$/.test(id)) && mids.size === 1 ? ids[0] : null;
}

/** 将 Cookie 查询限定在发消息的标签页所属 Cookie store，避免跨无痕/普通会话认错账号。 */
export async function bilibiliIdentityForSender(sender: UploadSender, extensionId: string, cookiesApi: CookiesApi): Promise<{ mid: string | null }> {
  if (!isBilibiliUploadSender(sender, extensionId)) return { mid: null };
  const stores = await cookiesApi.getAllCookieStores();
  const matching = stores.filter(store => store.tabIds.includes(sender.tab!.id!));
  if (matching.length !== 1) return { mid: null };
  const cookies = await cookiesApi.getAll({ url: BILIBILI_UPLOAD_URL, storeId: matching[0].id });
  return { mid: bilibiliMidFromCookies(cookies) };
}
