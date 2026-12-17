import type { Channel } from "../../../../packages/core/src/types";

/**
 * 只读的登录状态探测。
 *
 * 只检查浏览器里有没有该平台的登录 Cookie，**不读取 Cookie 值、不打开页面、不代替登录**。
 * 有登录记录不等于当前账号就是用户想发的那个；发布时仍由插件核对账号。没有登录记录
 * 则可以明确判为未登录，这是这条探测最有价值的方向（避免每次发布到一半才发现要登录）。
 */
export interface LoginStatusResult {
  known: boolean;
  loggedIn: boolean;
  message?: string;
}

interface Cookie {
  name: string;
  value: string;
  expirationDate?: number;
}

export interface CookiesApi {
  getAll(details: { url: string }): Promise<Cookie[]>;
}

const LOGIN_COOKIES: Record<Channel, { url: string; names: string[]; absentIsKnown?: boolean }> = {
  xiaohongshu: { url: "https://www.xiaohongshu.com/", names: ["web_session"] },
  zhihu: { url: "https://www.zhihu.com/", names: ["z_c0", "SESSIONID"], absentIsKnown: false },
  bilibili: { url: "https://www.bilibili.com/", names: ["SESSDATA"] },
  douyin: { url: "https://www.douyin.com/", names: ["sessionid", "sessionid_ss"] },
};

export async function readLoginStatus(channel: Channel, cookiesApi: CookiesApi): Promise<LoginStatusResult> {
  const spec = LOGIN_COOKIES[channel];
  if (!spec) return { known: false, loggedIn: false, message: "该平台暂不支持登录状态检测" };
  try {
    const cookies = await cookiesApi.getAll({ url: spec.url });
    const now = Date.now();
    const loggedIn = cookies.some((cookie) =>
      spec.names.includes(cookie.name) &&
      cookie.value.trim().length > 0 &&
      (!cookie.expirationDate || cookie.expirationDate * 1000 > now),
    );
    if (loggedIn) return { known: true, loggedIn: true };
    // 知乎的登录 Cookie 随版本变化过；读不到时按“未知”处理，不能据此断言用户未登录。
    if (spec.absentIsKnown === false) return { known: false, loggedIn: false, message: "未读到知乎登录记录，发布时再核对" };
    return { known: true, loggedIn: false };
  } catch {
    return { known: false, loggedIn: false, message: "无法读取浏览器登录状态" };
  }
}
