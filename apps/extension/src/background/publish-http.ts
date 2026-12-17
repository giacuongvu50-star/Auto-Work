/// <reference path="../chrome.d.ts" />
// Only retain status/time for the active publishing tab; never request bodies, cookies or URLs.
const watching = new Map<number, { failure?: number }>();
export function watchPublishHttp(tabId: number): () => void {
  watching.set(tabId, {});
  return () => { watching.delete(tabId); };
}
export function recordPublishHttp(details: { tabId: number; url: string; statusCode: number }): void {
  const entry = watching.get(details.tabId);
  if (!entry || details.statusCode !== 461) return;
  try {
    const url = new URL(details.url);
    if (url.origin !== 'https://creator.xiaohongshu.com' || !url.pathname.startsWith('/api/')) return;
    entry.failure = details.statusCode;
  } catch { /* invalid URL is not platform evidence */ }
}
export function publishHttpFailure(tabId: number): string | null {
  const status = watching.get(tabId)?.failure;
  return status ? `小红书投稿页接口返回 HTTP ${status}，平台未确认接收。请检查原投稿页提示并核对笔记管理；不要重复点击发布。该状态码本身不能确定具体原因。` : null;
}
export function registerPublishHttpObserver(): void {
  chrome.webRequest.onCompleted.addListener(recordPublishHttp, { urls: ['https://creator.xiaohongshu.com/api/*'] });
}
