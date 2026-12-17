import { zhihuId } from "../../../../packages/core/src/collection/accounts/collection";

/**
 * 知乎的**登录身份**怎么拿。
 *
 * ## 为什么不能像小红书那样读 DOM
 *
 * 小红书的创作者后台自己会调 `/api/galaxy/user/info`,主世界脚本观察那份响应就行。
 * 知乎的编辑器页面(`zhuanlan.zhihu.com/write`)**DOM 里没有任何指向自己主页的链接** ——
 * 实测整页 `a[href]` 只有 `javascript:void(0)` 和 `//www.zhihu.com` 两条。所以「从顶栏
 * 头像链接取 slug」这条路在这个页面上根本走不通。
 *
 * ## 走的是页面自己的接口响应
 *
 * 实测该页面加载时会自己发 `/api/v4/me?include=…url_token`,响应里的 `url_token`
 * 就是当前登录用户的 slug。**只观察副本** —— 不主动请求、不签名、不读请求头,
 * 与小红书那条同款纪律(`creator-identity.ts` 的注释里写着同样的分寸)。
 *
 * ⚠️ 这条路径**尚未在真实页面上端到端验证过**(观测到 slug 靠的是抓包看到的请求名)。
 * 首次接通必须实测;拿不到身份时 `prepare` 会**明确报错并停止**,不会猜。
 */
export const ZHIHU_EDITOR_ORIGIN = "https://zhuanlan.zhihu.com";
/**
 * 除编辑器页外,还需要观察的页面:**创作中心**。
 *
 * 「从浏览器读取已发布作品」在知乎走的是创作中心的文章列表(详情页被风控挡着,见
 * `published-note.ts`),而身份只能从页面自己的 `/api/v4/me` 拿 —— 所以那条路径也
 * 得有观察器。manifest 里把它限定在 `/creator/*`,不是整个 www.zhihu.com。
 */
export const ZHIHU_CREATOR_ORIGIN = "https://www.zhihu.com";
export const ZHIHU_CREATOR_PATH_PREFIX = "/creator/";
export const ZHIHU_IDENTITY_MESSAGE = "gravity-zhihu-identity-v1";
export const ZHIHU_IDENTITY_QUERY = "gravity-zhihu-identity-query-v1";
/** 与小红书一致:身份证据超过这个时长就不再用,宁可停下来重新观察 */
export const ZHIHU_IDENTITY_MAX_AGE = 180_000;

/**
 * 只认 `/api/v4/me` —— **按 pathname 匹配,不锁 host**。
 *
 * 页面发的这个请求未必落在 `zhuanlan.zhihu.com` 上(知乎的子域与主站都会调它),
 * 锁 host 会让观察落空;而 pathname `/api/v4/me` 在知乎域内语义唯一(就是「当前用户」),
 * 不存在把别人的数据当成自己的风险。
 */
/** 内容页采集要观察的两类路径 —— 与 `manifest.json` 里 `zhihu-identity.js` 的注入范围一致 */
export const ZHIHU_CONTENT_PATH_PREFIXES = ["/question/", "/pin/"] as const;

/**
 * 哪些知乎页面需要观察登录身份。
 *
 * 三处:**发布**(`zhuanlan` 编辑器页)、**读取已发布作品**(创作中心),以及
 * **内容页采集**(回答 `/question/*`、想法 `/pin/*`)—— 最后这一处是 2026-09-23 补的:
 * 采集那侧原先只从顶栏 DOM 读身份,而那条选择器从没在真机验证过,采集已发布文章时
 * 直接读不到(人明明登录着)。其余知乎页面仍然不注入 ——
 * 观察器会包住页面的 `fetch`/`XHR`,不该在跟 Gravity 无关的页面上做这件事。
 *
 * ⚠️ **这个谓词必须与 `manifest.json` 的注入范围逐条对齐** —— 两边不一致时不会有
 * 任何报错:主世界脚本照样注入,只是执行到第一行就 `return`,表现是「采集报『无法
 * 确认知乎登录身份』,而人明明登录着」。2026-09-23 加内容页采集时就正是这么漏的:
 * 注释与 manifest 都改了,**函数体没改**,于是回答页与想法页上的观察器一直空转。
 * 改 `manifest.json` 的 `content_scripts[1].matches` 时,回来把这里一起改。
 */
export function isZhihuWatchedPage(loc: { origin: string; pathname: string }): boolean {
  if (loc.origin === ZHIHU_EDITOR_ORIGIN) return true;
  if (loc.origin !== ZHIHU_CREATOR_ORIGIN) return false;
  return loc.pathname.startsWith(ZHIHU_CREATOR_PATH_PREFIX)
    || ZHIHU_CONTENT_PATH_PREFIXES.some((prefix) => loc.pathname.startsWith(prefix));
}

export function isZhihuIdentityUrl(value: string, base = ZHIHU_EDITOR_ORIGIN) {
  try {
    const url = new URL(value, base);
    return /(^|\.)zhihu\.com$/.test(url.hostname) && url.pathname === "/api/v4/me";
  } catch {
    return false;
  }
}

/**
 * 从 `/api/v4/me` 的响应里取 slug。
 *
 * **只看顶层 `url_token`** —— 不去响应里翻别的用户对象。这条与小红书那边
 * 「不搜索响应其他层级的作者或作品 ID」是同一条纪律:翻错一层就会把别人的 id
 * 当成本次登录身份,而那个错误是静默的。
 */
export function parseZhihuIdentity(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const token = (raw as { url_token?: unknown }).url_token;
  if (typeof token !== "string") return null;
  // 复用 core 的解析器校验形状,不再写一份正则 —— 两边漂了就会出现「采到了却存不进去」
  return zhihuId(`https://www.zhihu.com/people/${token}`, "account");
}
