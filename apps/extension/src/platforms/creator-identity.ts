export const CREATOR_ORIGIN = "https://creator.xiaohongshu.com";
export const IDENTITY_MESSAGE = "gravity-creator-identity-v1";
export const IDENTITY_QUERY = "gravity-creator-identity-query-v1";
export const IDENTITY_MAX_AGE = 180_000;

export function isCreatorIdentityUrl(value: string, base = CREATOR_ORIGIN) {
  try { const url = new URL(value, base); return url.origin === CREATOR_ORIGIN && url.pathname === "/api/galaxy/user/info"; }
  catch { return false; }
}

/**
 * 仅允许当前用户响应中的规范 ID，不搜索响应其他层级的作者或作品 ID。
 *
 * ## 两个键名都认：`userID`（现用）与 `userId`（旧写法）
 *
 * 2026-09-14 那版只读 `userId`，而那是我照第三方公开实现交叉核对出来的拼写，当时
 * 没有实机报文可对。站方实际返回的是 **`userID`**（2026-09-24 实机抓包）。JS 取属性
 * 区分大小写，于是 `data.userId` 恒为 `undefined`，身份**恒为 null** —— 不抛错、不崩溃，
 * 只是再也读不到账号，还被上头那句「请等待首页加载」说成了加载慢。
 *
 * 两种写法都接着：站方在大小写上来回改，都不会再变成一次静默失效。
 * 其余闸门一律不放宽（`code === 0`、`success !== false`、24 位 hex）。
 */
export function parseCreatorIdentity(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as { code?: unknown; success?: unknown; data?: { userId?: unknown; userID?: unknown } };
  const id = value.data?.userId ?? value.data?.userID;
  return value.code === 0 && value.success !== false && typeof id === "string" && /^[a-f0-9]{24}$/i.test(id) ? id.toLowerCase() : null;
}
