import { ZHIHU_IDENTITY_MAX_AGE, ZHIHU_IDENTITY_MESSAGE, ZHIHU_IDENTITY_QUERY, isZhihuIdentityUrl, isZhihuWatchedPage, parseZhihuIdentity } from "../platforms/zhihu-identity";

/**
 * 主世界:观察**页面自己**对 `/api/v4/me` 的调用副本。
 *
 * 与小红书那份(`creator-identity-main.ts`)是同一套写法与同一套纪律:不主动请求、
 * 不签名、不读请求头,只在响应成功后把结果回传。分开成两个文件而不是抽成通用函数,
 * 是因为两者的**判据与响应结构完全不同**(一个是 24 位 hex 的 `data.userId`,
 * 一个是 slug 的顶层 `url_token`),硬合并只会多一层没必要的抽象。
 */
export function observeZhihuIdentity(win: Window) {
  if (!isZhihuWatchedPage(win.location) || win.top !== win) return;
  const origin = win.location.origin; // 编辑器页与创作中心不同域,回传目标得是当前页自己的
  let sequence = 0;
  let snapshot: { accountId: string | null; observedAt: number } = { accountId: null, observedAt: 0 };
  const publish = () => win.postMessage({ type: ZHIHU_IDENTITY_MESSAGE, ...snapshot, accountId: Date.now() - snapshot.observedAt <= ZHIHU_IDENTITY_MAX_AGE ? snapshot.accountId : null }, origin);
  const begin = () => { snapshot = { accountId: null, observedAt: 0 }; publish(); return ++sequence; };
  const finish = (request: number, raw: unknown) => {
    if (request !== sequence) return;
    snapshot = { accountId: parseZhihuIdentity(raw), observedAt: Date.now() }; publish();
  };
  win.addEventListener("message", event => {
    if (event.source === win && event.origin === origin && event.data?.type === ZHIHU_IDENTITY_QUERY) publish();
  });
  win.addEventListener("pagehide", begin);

  const originalFetch = win.fetch;
  win.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!isZhihuIdentityUrl(url, win.location.href)) return originalFetch.call(this, input, init);
    const request = begin();
    const pending = originalFetch.call(this, input, init);
    // 原 Promise 原样交还页面；观察副本的失败不再产生额外的未处理拒绝。
    void pending.then(response => {
      if (response.ok) {
        return response.clone().json().then(raw => finish(request, raw), () => finish(request, null));
      }
      finish(request, null);
    }, () => finish(request, null)).catch(() => {
      try { finish(request, null); } catch { /* 页面退出时观察通知也可能失效 */ }
    });
    return pending;
  };

  const targets = new WeakMap<XMLHttpRequest, boolean>();
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    targets.set(this, isZhihuIdentityUrl(String(url), win.location.href));
    Reflect.apply(originalOpen, this, [method, url, ...rest]);
  } as typeof originalOpen;
  XMLHttpRequest.prototype.send = function (body) {
    if (targets.get(this)) {
      const request = begin();
      this.addEventListener("loadend", () => {
        try {
          finish(request, this.status >= 200 && this.status < 300 ? (this.responseType === "json" ? this.response : JSON.parse(this.responseText)) : null);
        } catch { finish(request, null); }
      }, { once: true });
    }
    return originalSend.call(this, body);
  };
}

observeZhihuIdentity(window);
