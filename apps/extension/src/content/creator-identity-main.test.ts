// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { observeCreatorIdentity } from "./creator-identity-main";
import { CREATOR_ORIGIN, IDENTITY_MAX_AGE, IDENTITY_QUERY, isCreatorIdentityUrl, parseCreatorIdentity } from "../platforms/creator-identity";
const id = "a".repeat(24);
const url = `${CREATOR_ORIGIN}/api/galaxy/user/info`;
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const originalOpen = XMLHttpRequest.prototype.open;
const originalSend = XMLHttpRequest.prototype.send;
afterEach(() => { XMLHttpRequest.prototype.open = originalOpen; XMLHttpRequest.prototype.send = originalSend; vi.useRealTimers(); vi.unstubAllGlobals(); });

function setup() {
  const listeners: Record<string, (e: any) => void> = {};
  const win: any = { location: { origin: CREATOR_ORIGIN, href: `${CREATOR_ORIGIN}/publish/publish` },
    fetch: vi.fn(), postMessage: vi.fn(), addEventListener: (name: string, fn: (e: any) => void) => { listeners[name] = fn; } };
  win.top = win;
  const original = win.fetch;
  observeCreatorIdentity(win);
  return { win, original, listeners };
}
function response(raw: unknown) {
  const result = new Response(JSON.stringify(raw));
  Object.defineProperty(result, "url", { value: url }); return result;
}

/**
 * ⚠️ 这些假响应必须照**实机报文**造，不能照 `parseCreatorIdentity` 的拼写造。
 *
 * 2026-09-24 抓包：真实响应里是 `data.userID`（大写 ID），而实现读的是 `data.userId`。
 * 当时测试造的假响应也跟着写 `userId` —— 两边共用同一个错误假设，于是这个字段名
 * 从没被验证过，一路绿灯到实机。此后任何一条断言都不许再「照着实现抄」。
 */
it("只提取当前用户接口的规范 ID，不认昵称、作品作者或失败响应", () => {
  expect(parseCreatorIdentity({ code: 0, success: true, data: { userID: id } })).toBe(id);
  // 旧写法兼容：站方在大小写上来回改，不该再变成一次静默失效
  expect(parseCreatorIdentity({ code: 0, data: { userId: id } })).toBe(id);
  for (const raw of [{ code: -1, data: { userID: id } }, { code: 0, success: false, data: { userID: id } }, { code: 0, data: { author: { userID: id } } }, { code: 0, data: { userID: "昵称" } }]) expect(parseCreatorIdentity(raw)).toBeNull();
  expect(isCreatorIdentityUrl(url)).toBe(true);
  expect(isCreatorIdentityUrl(`https://evil.example/api/galaxy/user/info`)).toBe(false);
});

it("观察页面 fetch 副本，保留原响应且跨世界只传 ID 和时间", async () => {
  const s = setup(); const result = response({ code: 0, data: { userID: id, token: "must-not-forward", userName: "姓名" } });
  s.original.mockResolvedValue(result);
  expect(await s.win.fetch(url)).toBe(result);
  await vi.waitFor(() => expect(s.win.postMessage.mock.calls.some(([m]: any) => m.accountId === id)).toBe(true));
  expect((await result.json()).data.token).toBe("must-not-forward");
  expect(JSON.stringify(s.win.postMessage.mock.calls)).not.toContain("must-not-forward");
  expect(JSON.stringify(s.win.postMessage.mock.calls)).not.toContain("姓名");
});

it("观察副本失败不影响页面取得原响应", async () => {
  const s = setup(); const result = response({ code: 0, data: { userID: id } });
  vi.spyOn(result, "clone").mockImplementation(() => { throw new Error("响应无法复制"); });
  s.original.mockResolvedValue(result);
  expect(await s.win.fetch(url)).toBe(result);
  expect(s.win.postMessage.mock.lastCall?.[0].accountId).toBeNull();
});

it("新的身份请求立即清空旧 ID，失败响应不继续沿用旧账号", async () => {
  const s = setup(); s.original.mockResolvedValue(response({ code: 0, data: { userID: id } }));
  await s.win.fetch(url); await vi.waitFor(() => expect(s.win.postMessage.mock.lastCall?.[0].accountId).toBe(id));
  s.original.mockResolvedValue(response({ code: -1 })); await s.win.fetch(url);
  expect(s.win.postMessage.mock.lastCall?.[0].accountId).toBeNull();
});

it("XHR 返回当前身份也能观察，非目标请求不读取", () => {
  class MockXhr {
    status = 200; responseType = "json"; responseURL = url; response = { code: 0, data: { userID: id } };
    listener = () => {}; open() {} send() {} addEventListener(_name: string, fn: () => void) { this.listener = fn; }
  }
  vi.stubGlobal("XMLHttpRequest", MockXhr);
  const s = setup(); const xhr = new XMLHttpRequest(); xhr.open("GET", url); xhr.send(); (xhr as any).listener();
  expect(s.win.postMessage.mock.lastCall?.[0].accountId).toBe(id);
});

it("页面重新查询时过期身份不返回，其他窗口不能查询", async () => {
  const s = setup(); s.original.mockResolvedValue(response({ code: 0, data: { userID: id } }));
  await s.win.fetch(url); await vi.waitFor(() => expect(s.win.postMessage.mock.lastCall?.[0].accountId).toBe(id));
  vi.useFakeTimers(); vi.setSystemTime(Date.now() + IDENTITY_MAX_AGE + 1);
  s.listeners.message({ source: s.win, origin: CREATOR_ORIGIN, data: { type: IDENTITY_QUERY } });
  expect(s.win.postMessage.mock.lastCall?.[0].accountId).toBeNull();
  const calls = s.win.postMessage.mock.calls.length;
  s.listeners.message({ source: {}, origin: CREATOR_ORIGIN, data: { type: IDENTITY_QUERY } }); await flush();
  expect(s.win.postMessage).toHaveBeenCalledTimes(calls);
});
