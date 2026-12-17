import { ZHIHU_IDENTITY_MAX_AGE, ZHIHU_IDENTITY_MESSAGE, ZHIHU_IDENTITY_QUERY, isZhihuWatchedPage, parseZhihuIdentity } from "../platforms/zhihu-identity";

/**
 * 隔离世界:接收主世界观察到的登录 slug。
 *
 * **回传的值要重新校验一遍**(用同一个 `parseZhihuIdentity`),不因为「是自家脚本发的」
 * 就信任 —— 主世界与页面共享全局, `postMessage` 对页面代码是可见的,任何人都能伪造一条
 * 同样 type 的消息。这是与小红书那份一致的分寸。
 */
let identity: { id: string; at: number } | null = null;
if (isZhihuWatchedPage(location)) {
  const origin = location.origin;
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== origin || event.data?.type !== ZHIHU_IDENTITY_MESSAGE) return;
    const { accountId, observedAt } = event.data;
    const parsed = parseZhihuIdentity({ url_token: accountId });
    identity = parsed && Number.isFinite(observedAt) && observedAt <= Date.now() ? { id: parsed, at: observedAt } : null;
  });
  window.addEventListener("pagehide", () => { identity = null; });
  window.postMessage({ type: ZHIHU_IDENTITY_QUERY }, origin);
}

/** 当前登录的知乎 slug;没观察到 / 过期 / 不合法时返 null(调用方据此停下来) */
export function currentZhihuId(): string | null {
  return identity && Date.now() - identity.at <= ZHIHU_IDENTITY_MAX_AGE ? identity.id : null;
}
