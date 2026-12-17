// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { observeDouyinIdentity } from "./douyin-identity-main";

const uid = "MS4wLjABAAAAabcdefghijklmnop";
const selfUrl = "https://www.douyin.com/aweme/v1/web/user/profile/self/";
const originalOpen = XMLHttpRequest.prototype.open;
afterEach(() => { XMLHttpRequest.prototype.open = originalOpen; });

describe("抖音主站身份观察", () => {
  it.each(["network", "clone", "json"] as const)("观察失败不改变原请求：%s", async (failure) => {
    const error = new TypeError("Failed to fetch");
    const result = {
      ok: true, url: selfUrl,
      clone: () => {
        if (failure === "clone") throw new TypeError("Body already used");
        return { json: () => Promise.reject(new SyntaxError("Invalid JSON")) };
      },
    };
    const pending = failure === "network" ? Promise.reject(error) : Promise.resolve(result);
    const postMessage = vi.fn();
    const win = {
      location: { origin: "https://www.douyin.com", href: "https://www.douyin.com/user/self" },
      top: null as unknown, fetch: vi.fn((_input: string) => pending), postMessage, addEventListener: vi.fn(),
    };
    win.top = win;
    observeDouyinIdentity(win as unknown as Window);
    const actual = win.fetch(selfUrl);
    expect(actual).toBe(pending);
    if (failure === "network") await expect(actual).rejects.toBe(error);
    else await expect(actual).resolves.toBe(result);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(postMessage).not.toHaveBeenCalled();
  });
  it("只从页面自己的本人资料成功响应读取 sec_uid，不主动请求", async () => {
    const fetch = vi.fn(async (input: string) => ({
      ok: true,
      url: input,
      clone: () => ({ json: async () => ({ status_code: 0, user: { sec_uid: uid, follower_count: 123, following_count: 0, cookie: "not-forwarded" } }) }),
    }));
    const postMessage = vi.fn();
    const win = {
      location: { origin: "https://www.douyin.com", href: "https://www.douyin.com/video/7300000000000000000" },
      top: null as unknown, fetch, postMessage, addEventListener: vi.fn(),
    };
    win.top = win;
    observeDouyinIdentity(win as unknown as Window);
    expect(fetch).not.toHaveBeenCalled();
    await win.fetch("https://www.douyin.com/aweme/v1/web/user/profile/other/");
    await Promise.resolve();
    expect(postMessage).not.toHaveBeenCalled();
    await win.fetch(selfUrl);
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: uid, metrics: expect.objectContaining({ followerCount: expect.objectContaining({ value: 123 }), followingCount: expect.objectContaining({ value: 0 }) }) }), "https://www.douyin.com",
    ));
    expect(JSON.stringify(postMessage.mock.calls)).not.toContain("not-forwarded");
  });
});
