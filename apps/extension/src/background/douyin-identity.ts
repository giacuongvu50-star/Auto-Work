import { DOUYIN_CREATOR_ORIGIN, DOUYIN_IDENTITY_PATHNAME, douyinSecUidFromRequestUrl } from "../../../../packages/core/src/platforms/douyin-identity";

// 视频上传与转码最多等待十分钟；这份证据只在当前标签页和本轮发布期间使用。
const MAX_AGE_MS = 15 * 60_000;
const observed = new Map<number, { id: string; at: number }>();

type CompletedRequest = { url: string; tabId: number; initiator?: string; statusCode: number };

/** 仅接收创作者后台成功完成的本人检查请求，不读取响应体或其他查询参数。 */
export function recordDouyinIdentityRequest(request: CompletedRequest, now = Date.now()): void {
  // 304 是浏览器用已缓存的成功响应完成条件请求，同样证明这次身份检查已到达服务端。
  if (request.tabId < 0 || request.initiator !== DOUYIN_CREATOR_ORIGIN || !(request.statusCode >= 200 && request.statusCode < 300 || request.statusCode === 304)) return;
  const id = douyinSecUidFromRequestUrl(request.url);
  if (id) observed.set(request.tabId, { id, at: now });
}

export function observedDouyinCreatorId(tabId: number, since = 0, now = Date.now()): string | null {
  const value = observed.get(tabId);
  if (!value) return null;
  if (now - value.at > MAX_AGE_MS || now < value.at) { observed.delete(tabId); return null; }
  return value.at >= since ? value.id : null;
}

/** 等这一轮的请求完成；不主动向抖音请求身份。 */
export async function waitForDouyinCreatorId(tabId: number, since: number, timeoutMs = 15_000): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const id = observedDouyinCreatorId(tabId, since);
    if (id) return id;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return observedDouyinCreatorId(tabId, since);
}

export function clearDouyinCreatorId(tabId: number): void { observed.delete(tabId); }

/** MV3 service worker 顶层同步注册，才能由请求事件唤醒。 */
export function registerDouyinIdentityObserver(): void {
  chrome.webRequest.onCompleted.addListener(
    recordDouyinIdentityRequest,
    { urls: [`${DOUYIN_CREATOR_ORIGIN}${DOUYIN_IDENTITY_PATHNAME}*`] },
  );
  chrome.tabs.onRemoved.addListener(clearDouyinCreatorId);
}
