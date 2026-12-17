// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { observeZhihuIdentity } from "./zhihu-identity-main";
import { observeCreatorIdentity } from "./creator-identity-main";

const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
afterEach(() => { XMLHttpRequest.prototype.open = open; XMLHttpRequest.prototype.send = send; });

describe.each([
  { name: "知乎", origin: "https://www.zhihu.com", path: "/creator/manage/creation/all", endpoint: "/api/v4/me", observe: observeZhihuIdentity, payload: { url_token: "account-one" }, id: "account-one" },
  { name: "小红书", origin: "https://creator.xiaohongshu.com", path: "/new/note-manager", endpoint: "/api/galaxy/user/info", observe: observeCreatorIdentity, payload: { code: 0, data: { userID: "a".repeat(24) } }, id: "a".repeat(24) },
])("$name 请求观察", ({ origin, path, endpoint, observe, payload, id }) => {
  function setup() {
    const original = vi.fn();
    const win: any = { location: { origin, pathname: path, href: origin + path }, fetch: original, postMessage: vi.fn(), addEventListener: vi.fn() };
    win.top = win;
    observe(win);
    return { win, original };
  }
  it("非身份请求保留同一个 Promise 与原始网络错误", async () => {
    const { win, original } = setup();
    const failure = new TypeError("Failed to fetch");
    const pending = Promise.reject(failure);
    original.mockReturnValue(pending);
    const result = win.fetch(origin + "/unrelated");
    expect(result).toBe(pending);
    await expect(result).rejects.toBe(failure);
    expect(win.postMessage).not.toHaveBeenCalled();
  });
  it("身份请求失败时清空旧身份，保留页面的原始拒绝", async () => {
    const { win, original } = setup();
    const response = new Response(JSON.stringify(payload));
    Object.defineProperty(response, "url", { value: origin + endpoint });
    original.mockResolvedValueOnce(response);
    await win.fetch(origin + endpoint);
    await vi.waitFor(() => expect(win.postMessage.mock.lastCall?.[0].accountId).toBe(id));
    const failure = new TypeError("Failed to fetch"), pending = Promise.reject(failure);
    original.mockReturnValueOnce(pending);
    const result = win.fetch(origin + endpoint);
    expect(result).toBe(pending);
    await expect(result).rejects.toBe(failure);
    expect(win.postMessage.mock.lastCall?.[0].accountId).toBeNull();
  });
  it("观察副本失败不能改变页面取得的响应", async () => {
    const { win, original } = setup();
    const response = new Response("{}");
    Object.defineProperty(response, "url", { value: origin + endpoint });
    vi.spyOn(response, "clone").mockImplementation(() => { throw new Error("cannot clone"); });
    const pending = Promise.resolve(response);
    original.mockReturnValue(pending);
    expect(win.fetch(origin + endpoint)).toBe(pending);
    await expect(pending).resolves.toBe(response);
    await vi.waitFor(() => expect(win.postMessage.mock.lastCall?.[0].accountId).toBeNull());
  });
});
