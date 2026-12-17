import { douyinId } from "../collection/accounts/collection";

/**
 * 抖音的**登录身份**从哪里读 —— 判据只有这一份。
 *
 * ## 为什么是「看请求 URL」而不是「读响应」
 *
 * 创作者后台加载时自己会发(2026-09-28 实机抓到):
 *
 *     https://creator.douyin.com/aweme/v1/creator/check/user/?sec_uid=MS4wLjABAAAA…&msToken=…
 *
 * **`sec_uid` 就挂在 query 上**。所以观察它不需要碰任何响应体 —— 比小红书那条
 * (拦 `/api/galaxy/user/info` 的响应再解析 `data.userID`)更轻,也更好审计:
 * 我们看到的只是一个地址,不是用户的数据。
 *
 * 而且这个 `sec_uid` 与我们从主页链接 `www.douyin.com/user/<sec_uid>` 存下来的是
 * **同一个 id 空间**。抖音内部另有一套数字 `uid`,本地换算不出来(要么走官方 API,
 * 要么靠短链 302 反解 —— 后者是发网络请求,采集链路的纪律不允许)。幸好这里给的不是它。
 *
 * ## 为什么这份规则在 core
 *
 * **两个消费者**:桌面端绑定时用它认出本人主页链接(`platforms/douyin.ts`),扩展在发布页
 * 上用它核对「当前登录的是不是选中的那个号」。两边各写一份的话,哪天平台换了路径就会出现
 * 「绑定时认得出、发布时认不出」这种最难查的不一致。
 *
 * ## 锁死 pathname,不接受「任何带 sec_uid 的请求」
 *
 * 后者会把页面因为别的原因提到的用户 id 当成当前登录身份,而那个错误是**静默**的
 * (`creator-identity.ts` 里记着同一条纪律:不搜索响应其他层级的作者或作品 ID)。
 * 样本只有一次实机、一个账号 —— 但判错的代价有界:认错的 id 与 `expectedAccountId`
 * 比不上,发布会**停下来**,不会发到别的号上。
 */
export const DOUYIN_CREATOR_ORIGIN = "https://creator.douyin.com";
export const DOUYIN_MAIN_ORIGIN = "https://www.douyin.com";
export const DOUYIN_SELF_PROFILE_PATHNAME = "/aweme/v1/web/user/profile/self/";
/** 创作者后台自己发的那条请求;`sec_uid` 在它的 query 上 */
export const DOUYIN_IDENTITY_PATHNAME = "/aweme/v1/creator/check/user/";

/**
 * 从一条请求的 URL 里取出当前登录的 `sec_uid`;不是那条请求、或形状不对就返 null。
 *
 * 形状校验复用 `douyinId`(它同时管着「主页链接 → 账号 id」那条路)—— 不在这里另写正则,
 * 两边漂了就会出现「绑定时存进去了、发布时解析不出来」。
 */
export function douyinSecUidFromRequestUrl(url: string, base?: string): string | null {
  try {
    const u = new URL(url, base);
    if (u.origin !== DOUYIN_CREATOR_ORIGIN || u.pathname !== DOUYIN_IDENTITY_PATHNAME) return null;
    const secUid = u.searchParams.get("sec_uid");
    return secUid ? douyinId(`https://www.douyin.com/user/${secUid}`, "account") : null;
  } catch {
    return null;
  }
}

/** `sec_uid` → 本人主页链接(桌面端绑定时落库的就是它);形状不对返 null */
export function douyinProfileUrlOf(secUid: string | null): string | null {
  if (!secUid) return null;
  const url = `https://www.douyin.com/user/${secUid}`;
  return douyinId(url, "account") ? url : null;
}

/** 主站页面自己的“本人资料”响应；只接受成功响应里明确给出的真实 sec_uid。 */
export function douyinSelfAccountIdFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as { status_code?: unknown; user?: { sec_uid?: unknown; secUid?: unknown } };
  if (body.status_code !== 0 || !body.user || typeof body.user !== "object") return null;
  const id = body.user.sec_uid ?? body.user.secUid;
  return typeof id === "string" && douyinProfileUrlOf(id) ? id : null;
}

export function isDouyinSelfProfileUrl(url: string, base?: string): boolean {
  try {
    const parsed = new URL(url, base);
    return parsed.origin === DOUYIN_MAIN_ORIGIN && parsed.pathname === DOUYIN_SELF_PROFILE_PATHNAME;
  } catch { return false; }
}

/** 这一页要不要观察登录身份 —— 只在创作者后台,别的抖音页面一律不注入观察器 */
export function isDouyinWatchedPage(loc: { origin: string }): boolean {
  return loc.origin === DOUYIN_CREATOR_ORIGIN;
}
