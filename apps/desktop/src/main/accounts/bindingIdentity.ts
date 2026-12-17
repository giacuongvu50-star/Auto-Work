import type { Page, Response } from "playwright-core";
import { idParserFor } from "@gravity/core";

/** 只读取页面自身的当前用户接口，不能拿正文作者或任意主页链接当登录身份。 */
export function watchBindingIdentity(page: Page, channel: "xiaohongshu" | "zhihu") {
  let profileUrl: string | undefined;
  let sequence = 0;
  const observe = async (response: Response) => {
    const url = new URL(response.url());
    const matched = channel === "xiaohongshu"
      ? url.origin === "https://creator.xiaohongshu.com" && url.pathname === "/api/galaxy/user/info"
      : url.protocol === "https:" && /(^|\.)zhihu\.com$/.test(url.hostname) && url.pathname === "/api/v4/me";
    if (!matched) return;
    const current = ++sequence;
    profileUrl = undefined;
    try {
      if (!response.ok()) return;
      const value = await response.json();
      const id = channel === "xiaohongshu"
        ? value.code === 0 && value.success !== false ? value.data?.userID ?? value.data?.userId : undefined
        : !value.error ? value.url_token : undefined;
      if (typeof id !== "string") return;
      const candidate = channel === "xiaohongshu" ? `https://www.xiaohongshu.com/user/profile/${id}` : `https://www.zhihu.com/people/${id}`;
      if (current === sequence && idParserFor(channel)?.account(candidate)) profileUrl = candidate;
    } catch { /* 未确认身份时等待后续响应，最终明确报错。 */ }
  };
  page.on("response", observe);
  return {
    async read(): Promise<string> {
      if (!profileUrl) {
        await page.goto(channel === "xiaohongshu" ? "https://creator.xiaohongshu.com/new/home" : "https://www.zhihu.com/creator", { waitUntil: "domcontentloaded", timeout: 30_000 });
      }
      const until = Date.now() + 15_000;
      while (!profileUrl && !page.isClosed() && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 250));
      if (!profileUrl) throw new Error("已登录，但未能确认平台账号身份，无法检查是否重复绑定；请在原账号上重新登录后再试");
      return profileUrl;
    },
    dispose() { page.off("response", observe); },
  };
}
