import { douyinAccountMetrics } from "../platforms/douyin-account";
import type { AccountReadResult } from "../../../../packages/core/src/collection/accounts/account-collection";
import { DOUYIN_MAIN_ORIGIN, douyinSecUidFromRequestUrl, douyinSelfAccountIdFromPayload, isDouyinSelfProfileUrl, isDouyinWatchedPage } from "../../../../packages/core/src/platforms/douyin-identity";

export const DOUYIN_IDENTITY_MESSAGE = "gravity-douyin-identity-v1";
export const DOUYIN_IDENTITY_QUERY = "gravity-douyin-identity-query-v1";
/** 与小红书 / 知乎一致:身份证据超过这个时长就不再用,宁可停下来重新观察 */
export const DOUYIN_IDENTITY_MAX_AGE = 180_000;

/**
 * 主世界观察页面自己的身份请求：创作中心读 check/user URL，主站读
 * user/profile/self 的成功响应。读取 sec_uid 与四项累计统计，不主动请求或读取请求头。
 * 必须在 document_start 安装，才能接住页面加载时的请求。
 */
export function observeDouyinIdentity(win: Window) {
  const creatorPage = isDouyinWatchedPage(win.location);
  const mainPage = win.location.origin === DOUYIN_MAIN_ORIGIN;
  if ((!creatorPage && !mainPage) || win.top !== win) return;
  const origin = win.location.origin;
  let snapshot: { accountId: string | null; observedAt: number; metrics?: AccountReadResult["metrics"] | null } = { accountId: null, observedAt: 0 };
  const publish = () =>
    win.postMessage(
      {
        type: DOUYIN_IDENTITY_MESSAGE,
        ...snapshot,
        // 过期的证据当作没有 —— 与另外两家同一条纪律
        accountId: Date.now() - snapshot.observedAt <= DOUYIN_IDENTITY_MAX_AGE ? snapshot.accountId : null,
      },
      origin,
    );
  /** 看到一条就记下来。**只认第一条有效的**:后面若出现别的 sec_uid(页面因为别的原因
   *  查了另一个用户),不覆盖已经认下的登录身份 —— 覆盖等于让后来的噪声改写身份。 */
  const observeCreator = (url: string) => {
    if (!creatorPage) return;
    if (snapshot.accountId) return;
    const id = douyinSecUidFromRequestUrl(url, win.location.href);
    if (!id) return;
    snapshot = { accountId: id, observedAt: Date.now() };
    publish();
  };

  const observeSelf = (payload: unknown) => {
    const id = douyinSelfAccountIdFromPayload(payload);
    if (!id) return;
    // 主站的本人资料响应会随登录账号变化；新响应覆盖旧身份。
    snapshot = { accountId: id, observedAt: Date.now(), metrics: douyinAccountMetrics(payload) };
    publish();
  };

  win.addEventListener("message", (event) => {
    if (event.source === win && event.origin === origin && event.data?.type === DOUYIN_IDENTITY_QUERY) publish();
  });
  // 离开页面就作废:同一个标签页换了账号时,旧身份不能留着
  win.addEventListener("pagehide", () => { snapshot = { accountId: null, observedAt: 0 }; publish(); });

  const originalFetch = win.fetch;
  win.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    observeCreator(url);
    const response = originalFetch.call(this as typeof win, input as RequestInfo, init);
    if (mainPage && isDouyinSelfProfileUrl(url, win.location.href)) {
      void response.then(result => {
        if (result.ok && isDouyinSelfProfileUrl(result.url)) return result.clone().json().then(observeSelf);
      }, () => {}).catch(() => {});
    }
    return response;
  } as typeof win.fetch;

  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    observeCreator(String(url));
    if (mainPage && isDouyinSelfProfileUrl(String(url), win.location.href)) {
      this.addEventListener("loadend", () => {
        if (this.status < 200 || this.status >= 300 || !isDouyinSelfProfileUrl(this.responseURL)) return;
        try { observeSelf(this.responseType === "json" ? this.response : JSON.parse(this.responseText)); }
        catch { /* 非 JSON 响应不是登录身份 */ }
      }, { once: true });
    }
    Reflect.apply(originalOpen, this, [method, url, ...rest]);
  } as typeof originalOpen;
}

observeDouyinIdentity(window);
