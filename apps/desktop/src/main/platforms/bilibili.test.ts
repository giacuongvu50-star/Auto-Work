import { describe, expect, it, vi } from "vitest";
vi.mock("./creator-period", () => ({ readBilibiliPeriod: vi.fn(async () => null) }));
import { BilibiliAdapter, bilibiliCreatorPage, bilibiliProfileStatsFromItems, bilibiliProfileUrlFromCookies } from "./bilibili";

const SESSION = [
  { name: "DedeUserID", value: "12345678" },
  { name: "SESSDATA", value: "session-value" },
];

function fakeContext(url: string, cookies = SESSION) {
  const page = {
    goto: vi.fn(async () => {}),
    url: vi.fn(() => url),
    close: vi.fn(async () => {}),
  };
  const clearCookies = vi.fn(async () => {});
  const readCookies = vi.fn(async () => cookies);
  const ctx = {
    userDataDir: "/tmp/gravity-bilibili-bind-test",
    context: { pages: () => [page], newPage: async () => page, clearCookies, cookies: readCookies },
  } as never;
  return { ctx, page, clearCookies, readCookies };
}

describe("B站自动绑定", () => {
  it("只接受创作中心地址，登录页和相似域名不算成功", () => {
    expect(bilibiliCreatorPage("https://member.bilibili.com/platform/home")).toBe(true);
    expect(bilibiliCreatorPage("https://passport.bilibili.com/login")).toBe(false);
    expect(bilibiliCreatorPage("https://member.bilibili.com.evil.test/platform/home")).toBe(false);
    expect(bilibiliCreatorPage("https://member.bilibili.com/platforming/home")).toBe(false);
  });

  it("只从当前会话的身份 Cookie 得到 mid，缺会话或身份歧义时停止", () => {
    expect(bilibiliProfileUrlFromCookies(SESSION)).toBe("https://space.bilibili.com/12345678");
    expect(bilibiliProfileUrlFromCookies([...SESSION, ...SESSION])).toBe("https://space.bilibili.com/12345678");
    expect(bilibiliProfileUrlFromCookies(SESSION.slice(0, 1))).toBeNull();
    expect(bilibiliProfileUrlFromCookies([...SESSION, { name: "DedeUserID", value: "87654321" }])).toBeNull();
    expect(bilibiliProfileUrlFromCookies([{ name: "DedeUserID", value: "not-a-mid" }, SESSION[1]!])).toBeNull();
  });

  it("先清旧 Cookie，再打开登录入口；身份确认后返回主页链接", async () => {
    const { ctx, page, clearCookies, readCookies } = fakeContext("https://member.bilibili.com/platform/home");
    const result = await new BilibiliAdapter().loginAndBind(ctx, { timeoutMs: 1000 });
    expect(result.ok).toBe(true);
    expect(result.value?.profileUrl).toBe("https://space.bilibili.com/12345678");
    expect(result.value?.cookiePath).toBe("/tmp/gravity-bilibili-bind-test");
    expect(clearCookies).toHaveBeenCalledOnce();
    expect(page.goto).toHaveBeenCalledWith("https://member.bilibili.com/platform/home", expect.anything());
    expect(clearCookies.mock.invocationCallOrder[0]).toBeLessThan(page.goto.mock.invocationCallOrder[0]!);
    expect(readCookies).toHaveBeenCalledWith("https://member.bilibili.com");
    expect(page.close).toHaveBeenCalledOnce();
  });

  it("登录页不能凭 Cookie 被误判为绑定成功", async () => {
    const { ctx, readCookies } = fakeContext("https://passport.bilibili.com/login");
    const result = await new BilibiliAdapter().loginAndBind(ctx, { timeoutMs: 0 });
    expect(result.ok).toBe(false);
    expect(result.needsUserAction).toMatch(/登录身份/);
    expect(readCookies).not.toHaveBeenCalled();
  });
});

describe("B站本人主页累计数据", () => {
  it("读取唯一的粉丝数和关注数，保留 0 和平台完整数值", () => {
    expect(bilibiliProfileStatsFromItems([{ label: "关注数", value: "0" }, { label: "粉丝数", value: "1,234" }])).toEqual({ followingCount: 0, followerCount: 1234 });
    expect(bilibiliProfileStatsFromItems([{ label: "关注数", value: "1.2万" }, { label: "粉丝数", value: "3" }])).toEqual({ followingCount: 12000, followerCount: 3 });
  });

  it("标签重复、缺失或数字不确定时不写入", () => {
    expect(bilibiliProfileStatsFromItems([{ label: "粉丝数", value: "0" }])).toBeNull();
    expect(bilibiliProfileStatsFromItems([{ label: "关注数", value: "1" }, { label: "粉丝数", value: "0" }, { label: "粉丝数", value: "9" }])).toBeNull();
    expect(bilibiliProfileStatsFromItems([{ label: "关注数", value: "1" }, { label: "粉丝数", value: "--" }])).toBeNull();
  });

  it("只从所选 mid 的主页读数，跳转到别的账号时停止", async () => {
    let url = "https://space.bilibili.com/12345678";
    const waitFor = vi.fn(async () => {});
    const evaluate = vi.fn(async () => [{ label: "关注数", value: "0" }, { label: "粉丝数", value: "3" }]);
    const page = { goto: vi.fn(async () => {}), url: () => url, locator: () => ({ first: () => ({ waitFor }) }), evaluate };
    const ctx = { context: { pages: () => [page] }, userDataDir: "/tmp/gravity-bilibili-stats-test" } as never;
    const adapter = new BilibiliAdapter();
    expect(await adapter.readAccountStats(ctx, { profileUrl: url })).toMatchObject({ ok: true, value: { followingCount: 0, followerCount: 3 } });
    expect(page.goto).toHaveBeenCalledWith(url, expect.anything());
    url = "https://space.bilibili.com/87654321";
    expect(await adapter.readAccountStats(ctx, { profileUrl: "https://space.bilibili.com/12345678" })).toMatchObject({ ok: false, error: expect.stringMatching(/所选账号/) });
    expect(evaluate).toHaveBeenCalledTimes(1);
  });
});
