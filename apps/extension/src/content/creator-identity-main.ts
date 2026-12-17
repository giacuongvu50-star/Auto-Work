import { CREATOR_ORIGIN, IDENTITY_MAX_AGE, IDENTITY_MESSAGE, IDENTITY_QUERY, isCreatorIdentityUrl, parseCreatorIdentity } from "../platforms/creator-identity";

/** 在页面自己的网络调用完成后观察副本，不主动请求、签名或读取请求头。 */
export function observeCreatorIdentity(win: Window) {
  if (win.location.origin !== CREATOR_ORIGIN || win.top !== win) return;
  let sequence = 0;
  let snapshot: { accountId: string | null; observedAt: number } = { accountId: null, observedAt: 0 };
  const publish = () => win.postMessage({ type: IDENTITY_MESSAGE, ...snapshot, accountId: Date.now() - snapshot.observedAt <= IDENTITY_MAX_AGE ? snapshot.accountId : null }, CREATOR_ORIGIN);
  const begin = () => { snapshot = { accountId: null, observedAt: 0 }; publish(); return ++sequence; };
  const finish = (request: number, raw: unknown) => {
    if (request !== sequence) return;
    snapshot = { accountId: parseCreatorIdentity(raw), observedAt: Date.now() }; publish();
  };
  win.addEventListener("message", event => {
    if (event.source === win && event.origin === CREATOR_ORIGIN && event.data?.type === IDENTITY_QUERY) publish();
  });
  win.addEventListener("pagehide", begin);
  const originalFetch = win.fetch;
  win.fetch = function(input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!isCreatorIdentityUrl(url, win.location.href)) return originalFetch.call(this, input, init);
    const request = begin();
    const pending = originalFetch.call(this, input, init);
    // 原 Promise 原样交还页面；观察副本的失败不再产生额外的未处理拒绝。
    void pending.then(response => {
      if (response.ok && isCreatorIdentityUrl(response.url, win.location.href)) {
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
  XMLHttpRequest.prototype.open = function(this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    targets.set(this, isCreatorIdentityUrl(String(url), win.location.href));
    Reflect.apply(originalOpen, this, [method, url, ...rest]);
  } as typeof originalOpen;
  XMLHttpRequest.prototype.send = function(body) {
    if (targets.get(this)) {
      const request = begin();
      this.addEventListener("loadend", () => {
        try {
          finish(request, this.status >= 200 && this.status < 300 && isCreatorIdentityUrl(this.responseURL) ? this.responseType === "json" ? this.response : JSON.parse(this.responseText) : null);
        } catch { finish(request, null); }
      }, { once: true });
    }
    return originalSend.call(this, body);
  };
}

observeCreatorIdentity(window);
