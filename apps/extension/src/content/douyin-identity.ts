import { validateAccountReadResult, type AccountReadResult } from "../../../../packages/core/src/collection/accounts/account-collection";
import { DOUYIN_MAIN_ORIGIN, douyinProfileUrlOf, douyinSecUidFromRequestUrl, isDouyinWatchedPage } from "../../../../packages/core/src/platforms/douyin-identity";
import { DOUYIN_IDENTITY_MAX_AGE, DOUYIN_IDENTITY_MESSAGE, DOUYIN_IDENTITY_QUERY } from "./douyin-identity-main";

/**
 * 隔离世界:接收主世界观察到的 `sec_uid`。
 *
 * **回传的值要重新校验一遍**,不因为「是自家脚本发的」就信任 —— 主世界与页面共享全局,
 * `postMessage` 对页面代码是可见的,任何人都能伪造一条同样 type 的消息。
 * 这是与小红书 / 知乎那两份一致的分寸。
 *
 * 校验走的是**同一条规则**:把 id 拼回那条请求的形状再解一遍。这样「什么算合法身份」
 * 全仓只有 core 里那一份定义。
 */
let identity: { id: string; at: number; metrics?: AccountReadResult["metrics"] } | null = null;

/** 把回传的 id 按原规则重新解一遍;伪造的、形状不对的一律返 null */
function revalidate(accountId: unknown): string | null {
  if (typeof accountId !== "string" || !accountId) return null;
  const profileUrl = douyinProfileUrlOf(accountId);
  if (!profileUrl) return null;
  // 再走一遍「请求 URL → sec_uid」那条路:与主世界认它时用的是同一个函数
  return douyinSecUidFromRequestUrl(
    `https://creator.douyin.com/aweme/v1/creator/check/user/?sec_uid=${encodeURIComponent(accountId)}`,
  );
}

if (isDouyinWatchedPage(location) || location.origin === DOUYIN_MAIN_ORIGIN) {
  const origin = location.origin;
  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== origin || event.data?.type !== DOUYIN_IDENTITY_MESSAGE) return;
    const { accountId, observedAt } = event.data;
    const parsed = revalidate(accountId);
    let metrics: AccountReadResult["metrics"] | undefined;
    if (parsed && origin === DOUYIN_MAIN_ORIGIN && event.data.metrics) {
      try { metrics = validateAccountReadResult({ protocolVersion: "account-v2", platform: "douyin", taskId: "snapshot", sourceAccountId: parsed, loggedAccountId: parsed, metrics: event.data.metrics }).metrics; } catch { /* 格式错误的统计不跨世界传递。 */ }
    }
    identity = parsed && Number.isFinite(observedAt) && observedAt <= Date.now() ? { id: parsed, at: observedAt, metrics } : null;
  });
  window.addEventListener("pagehide", () => { identity = null; });
  window.postMessage({ type: DOUYIN_IDENTITY_QUERY }, origin);
}

/** 当前登录的抖音 sec_uid;没观察到 / 过期 / 不合法时返 null(调用方据此停下来) */
export function currentDouyinId(): string | null {
  return identity && Date.now() - identity.at <= DOUYIN_IDENTITY_MAX_AGE ? identity.id : null;
}

/** 统计与身份来自同一条本人资料响应，过期后一起失效。 */
export function currentDouyinAccount() {
  return currentDouyinId() && identity?.metrics ? { id: identity.id, metrics: identity.metrics } : null;
}
