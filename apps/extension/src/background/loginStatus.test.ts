import { describe, expect, it, vi } from "vitest";
import { readLoginStatus } from "./loginStatus";

const cookies = (rows: Array<{ name: string; value: string; expirationDate?: number }>) => ({ getAll: vi.fn(async () => rows) });

describe("浏览器登录状态探测", () => {
  it.each([
    ["xiaohongshu", "web_session"],
    ["zhihu", "z_c0"],
    ["bilibili", "SESSDATA"],
    ["douyin", "sessionid_ss"],
  ] as const)("%s 有对应登录 Cookie 时报告已登录", async (channel, name) => {
    const api = cookies([{ name, value: "session" }]);
    await expect(readLoginStatus(channel, api)).resolves.toMatchObject({ known: true, loggedIn: true });
  });

  it("知乎新版 SESSIONID 也视为已登录", async () => {
    const api = cookies([{ name: "SESSIONID", value: "session" }]);
    await expect(readLoginStatus("zhihu", api)).resolves.toMatchObject({ known: true, loggedIn: true });
  });

  it("没有登录 Cookie 时明确报告未登录", async () => {
    await expect(readLoginStatus("xiaohongshu", cookies([]))).resolves.toEqual({ known: true, loggedIn: false });
  });

  it("知乎读不到登录 Cookie 时返回未知，不断言未登录", async () => {
    await expect(readLoginStatus("zhihu", cookies([]))).resolves.toMatchObject({ known: false, loggedIn: false });
  });

  it("过期 Cookie 不算登录", async () => {
    const api = cookies([{ name: "web_session", value: "old", expirationDate: Math.floor(Date.now() / 1000) - 60 }]);
    await expect(readLoginStatus("xiaohongshu", api)).resolves.toEqual({ known: true, loggedIn: false });
  });

  it("空值的登录 Cookie 不算登录", async () => {
    await expect(readLoginStatus("douyin", cookies([{ name: "sessionid", value: "   " }]))).resolves.toEqual({ known: true, loggedIn: false });
  });

  it("读取失败时返回未知，不伪造成未登录", async () => {
    const api = { getAll: vi.fn(async () => { throw new Error("permission"); }) };
    await expect(readLoginStatus("bilibili", api)).resolves.toEqual({ known: false, loggedIn: false, message: "无法读取浏览器登录状态" });
  });
});
