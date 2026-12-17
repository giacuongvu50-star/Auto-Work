import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  ZHIHU_CONTENT_PATH_PREFIXES,
  ZHIHU_CREATOR_ORIGIN,
  ZHIHU_EDITOR_ORIGIN,
  isZhihuIdentityUrl,
  isZhihuWatchedPage,
  parseZhihuIdentity,
} from "./zhihu-identity";

/**
 * manifest 里 `zhihu-identity.js`(主世界观察器)实际注入哪些页面。
 *
 * 这份范围**必须**与 `isZhihuWatchedPage` 的谓词一致,不一致时不会报任何错:脚本照样
 * 注入,执行到第一行就 `return`,表现是「采集报『无法确认知乎登录身份』,而人明明登录着」。
 * 2026-09-23 加内容页采集时就是这么漏的 —— 注释与 manifest 都改了,**函数体没改**,
 * 于是回答页与想法页上的观察器一直空转。所以这里不手抄一份页面清单,直接拿 manifest
 * 当判据把两边锁在一起。
 */
function identityScopes(): string[] {
  const manifest = JSON.parse(readFileSync("apps/extension/manifest.json", "utf8"));
  const entry = manifest.content_scripts.find((script: { js: string[] }) => script.js.includes("zhihu-identity.js"));
  expect(entry, "manifest 里找不到 zhihu-identity.js 的注入条目").toBeTruthy();
  return entry.matches as string[];
}

it("谓词与 manifest 的注入范围一致 —— 差一处就是「注入了但空转」", () => {
  const scopes = identityScopes();
  expect(scopes.length).toBeGreaterThan(0);
  for (const pattern of scopes) {
    // 把 match pattern 还原成一个具体 URL:`https://www.zhihu.com/pin/*` → `/pin/sample`
    const url = new URL(pattern.replace(/\*$/, "").replace(/\/$/, "/sample"));
    expect(isZhihuWatchedPage({ origin: url.origin, pathname: url.pathname }), pattern).toBe(true);
  }
});

it("回答页与想法页在观察范围内 —— 采集那侧的身份只能从观察器来", () => {
  for (const prefix of ZHIHU_CONTENT_PATH_PREFIXES) {
    expect(isZhihuWatchedPage({ origin: ZHIHU_CREATOR_ORIGIN, pathname: `${prefix}123` })).toBe(true);
  }
});

it("其余知乎页面一律不观察 —— 观察器会包住页面的 fetch/XHR", () => {
  for (const pathname of ["/", "/search", "/people/77-83-6-35-27", "/hot", "/creatorx/manage"]) {
    expect(isZhihuWatchedPage({ origin: ZHIHU_CREATOR_ORIGIN, pathname }), pathname).toBe(false);
  }
  expect(isZhihuWatchedPage({ origin: ZHIHU_EDITOR_ORIGIN, pathname: "/write" })).toBe(true);
  expect(isZhihuWatchedPage({ origin: "https://evil.example", pathname: "/creator/manage/creation" })).toBe(false);
  expect(isZhihuWatchedPage({ origin: "https://www.zhihu.com.evil.test", pathname: "/pin/1" })).toBe(false);
});

it("身份接口只认 /api/v4/me —— 按 pathname 匹配、不锁 host", () => {
  expect(isZhihuIdentityUrl("https://www.zhihu.com/api/v4/me?include=url_token")).toBe(true);
  expect(isZhihuIdentityUrl("https://zhuanlan.zhihu.com/api/v4/me")).toBe(true);
  expect(isZhihuIdentityUrl("/api/v4/me", ZHIHU_EDITOR_ORIGIN)).toBe(true);
  expect(isZhihuIdentityUrl("https://www.zhihu.com/api/v4/me/other")).toBe(false);
  expect(isZhihuIdentityUrl("https://www.zhihu.com/api/v4/members/other")).toBe(false);
  expect(isZhihuIdentityUrl("https://evil.example/api/v4/me")).toBe(false);
  expect(isZhihuIdentityUrl("https://zhihu.com.evil.test/api/v4/me")).toBe(false);
});

it("只取顶层 url_token,不去响应里翻别人的 slug", () => {
  expect(parseZhihuIdentity({ url_token: "77-83-6-35-27" })).toBe("77-83-6-35-27");
  for (const raw of [
    { data: { url_token: "someone-else" } },
    { url_token: { url_token: "nested" } },
    { url_token: 123 },
    { url_token: "" },
    { url_token: "两个 空格" },
    null,
    "url_token",
  ]) {
    expect(parseZhihuIdentity(raw)).toBeNull();
  }
});
