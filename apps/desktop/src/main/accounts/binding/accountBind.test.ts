import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ add: vi.fn(), update: vi.fn(), list: vi.fn(), active: vi.fn(), launch: vi.fn(), login: vi.fn(), close: vi.fn() }));
vi.mock("../../repo", () => ({ addMediaAccount: mocks.add, updateMediaAccount: mocks.update, listMediaAccounts: vi.fn(() => { throw new Error("禁止云端读取回退本地"); }), getActiveProfileId: vi.fn(() => { throw new Error("禁止使用本地档案"); }) }));
vi.mock("../../apiClient", () => ({ apiMode: () => true, apiV1: { listMediaAccounts: mocks.list, getActiveProfile: mocks.active } }));
vi.mock("../../publish/delivery/publisher", () => ({ launchContext: mocks.launch }));
vi.mock("../../platforms/registry", () => ({ getAdapter: () => ({ loginAndBind: mocks.login }) }));
vi.mock("../../platforms/adapter-runtime", () => ({ makeDesktopContext: () => ({}) }));
vi.mock("node:fs", () => ({ existsSync: () => true }));
import { bindAccount, retryBindAccount } from "./accountBind";
const input = {
  channel: "xiaohongshu" as const,
  displayName: "test",
  consentAt: 1,
  consentVersion: "GRAVITY-AUTOPUB-RA-001@v2.1",
};
beforeEach(() => {
  vi.clearAllMocks(); vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
  mocks.active.mockResolvedValue({ profile: { id: "cloud-profile" } });
  mocks.add.mockResolvedValue({ id: "a" }); mocks.update.mockResolvedValue(undefined);
  mocks.list.mockResolvedValue({ accounts: [{ id: "a", channel: "xiaohongshu", profileId: "cloud-profile", autoDisabled: true }] });
  mocks.close.mockResolvedValue(undefined); mocks.launch.mockResolvedValue({ context: { close: mocks.close }, profileDir: "profile" });
  mocks.login.mockResolvedValue({ ok: true, value: { profileUrl: "https://www.xiaohongshu.com/user/profile/0123456789abcdef01234567" } });
});
afterEach(() => vi.unstubAllGlobals());
describe("云端账号绑定", () => {
  it("绑定使用服务端档案与账号，完成后释放浏览器", async () => {
    expect(await bindAccount(input)).toMatchObject({ ok: true, accountId: "a" });
    expect(mocks.add).toHaveBeenCalledWith(expect.objectContaining({ profileId: "cloud-profile", autoDisabled: true }));
    // 版本必须随绑定一起落库:漏传的话新账号会变成「版本未知」,而「未知」按规则
    // **不重新征求同意** —— 也就是文书改版后它永远不会被要求重签,静默且事后无法区分
    expect(mocks.add).toHaveBeenCalledWith(
      expect.objectContaining({ consentVersion: "GRAVITY-AUTOPUB-RA-001@v2.1" }),
    );
    expect(mocks.update).toHaveBeenCalledWith("a", expect.objectContaining({ autoDisabled: false }));
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it("B 站首次绑定与重试都在启动浏览器前重建独立档案", async () => {
    mocks.list.mockResolvedValue({ accounts: [{ id: "a", channel: "bilibili", profileId: "cloud-profile", autoDisabled: true }] });
    mocks.login.mockResolvedValue({ ok: true, value: { profileUrl: "https://space.bilibili.com/12345678" } });
    expect(await bindAccount({ ...input, channel: "bilibili" })).toMatchObject({ ok: true, profileUrl: "https://space.bilibili.com/12345678" });
    expect(await retryBindAccount("a")).toMatchObject({ ok: true, profileUrl: "https://space.bilibili.com/12345678" });
    expect(mocks.launch).toHaveBeenCalledTimes(2);
    for (const call of mocks.launch.mock.calls) expect(call[1]).toMatchObject({ resetProfile: true });
  });
  it("重绑已启用的 B 站账号时先停用，失败后保持停用", async () => {
    mocks.list.mockResolvedValue({ accounts: [{ id: "a", channel: "bilibili", profileId: "cloud-profile", autoDisabled: false }] });
    mocks.login.mockResolvedValue({ ok: false, error: "扫码超时" });
    expect(await retryBindAccount("a")).toMatchObject({ ok: false, error: "扫码超时" });
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith("a", { autoDisabled: true });
    expect(mocks.update.mock.invocationCallOrder[0]).toBeLessThan(mocks.launch.mock.invocationCallOrder[0]);
  });
  it("浏览器启动失败时标记可重试", async () => {
    mocks.launch.mockRejectedValue(new Error("未找到 Chrome"));
    expect(await bindAccount(input)).toMatchObject({ ok: false, error: expect.stringContaining("Chrome") });
    expect(mocks.update).toHaveBeenCalledWith("a", { autoDisabled: true });
  });
  it("平台登录失败也会释放 profile 锁", async () => {
    mocks.login.mockResolvedValue({ ok: false, error: "超时" });
    expect(await bindAccount(input)).toMatchObject({ ok: false }); expect(mocks.close).toHaveBeenCalledOnce();
  });
  it("重试启动失败返回中文错误，成功后解除停用", async () => {
    mocks.launch.mockRejectedValueOnce(new Error("未找到 Chrome"));
    expect(await retryBindAccount("a")).toMatchObject({ ok: false, error: expect.stringContaining("Chrome") });
    expect(await retryBindAccount("a")).toMatchObject({ ok: true }); expect(mocks.update).toHaveBeenCalledWith("a", expect.objectContaining({ autoDisabled: false }));
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it("已启用抖音账号补主页时先停用，扫码失败后保持停用", async () => {
    mocks.list.mockResolvedValue({ accounts: [{ id: "a", channel: "douyin", profileId: "cloud-profile", autoDisabled: false, profileUrl: null }] });
    mocks.login.mockResolvedValue({ ok: false, error: "扫码超时" });
    expect(await retryBindAccount("a")).toMatchObject({ ok: false, error: "扫码超时" });
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith("a", { autoDisabled: true });
    expect(mocks.update.mock.invocationCallOrder[0]).toBeLessThan(mocks.launch.mock.invocationCallOrder[0]);
    expect(mocks.launch).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), expect.objectContaining({ resetProfile: true }));
  });
  it("已启用抖音账号补主页成功后恢复启用", async () => {
    mocks.list.mockResolvedValue({ accounts: [{ id: "a", channel: "douyin", profileId: "cloud-profile", autoDisabled: false, profileUrl: null }] });
    mocks.login.mockResolvedValue({ ok: true, value: { profileUrl: "https://www.douyin.com/user/MS4wLjABAAAAabcdefghijklmnop" } });
    expect(await retryBindAccount("a")).toMatchObject({ ok: true, profileUrl: "https://www.douyin.com/user/MS4wLjABAAAAabcdefghijklmnop" });
    expect(mocks.update.mock.calls).toEqual([
      ["a", { autoDisabled: true }],
      ["a", { autoDisabled: false, profileUrl: "https://www.douyin.com/user/MS4wLjABAAAAabcdefghijklmnop" }],
    ]);
  });
  it("停用账号失败时不清除仍在使用的抖音浏览器档案", async () => {
    mocks.list.mockResolvedValue({ accounts: [{ id: "a", channel: "douyin", profileId: "cloud-profile", autoDisabled: false, profileUrl: null }] });
    mocks.update.mockRejectedValueOnce(new Error("服务端暂不可达"));
    expect(await retryBindAccount("a")).toMatchObject({ ok: false, error: expect.stringContaining("服务端暂不可达") });
    expect(mocks.launch).not.toHaveBeenCalled();
  });
});

it("服务端账号查询失败不启动浏览器、不回退本地", async () => {
  mocks.list.mockRejectedValue(new Error("服务不可达"));
  expect(await bindAccount(input)).toMatchObject({ ok: false, error: expect.stringContaining("服务不可达") });
  expect(await retryBindAccount("a")).toMatchObject({ ok: false, error: expect.stringContaining("服务不可达") });
  expect(mocks.launch).not.toHaveBeenCalled();
});
it("没有服务端活跃档案时不创建本地账号", async () => {
  mocks.active.mockResolvedValue({ profile: null });
  expect(await bindAccount(input)).toMatchObject({ ok: false });
  expect(mocks.add).not.toHaveBeenCalled(); expect(mocks.launch).not.toHaveBeenCalled();
});

it("浏览器启动及停用请求同时失败后，服务恢复仍会真正重试绑定", async () => {
  let saved: any;
  mocks.add.mockImplementationOnce(async (input) => { saved = { ...input, id: "a" }; return saved; });
  mocks.list.mockImplementation(async () => ({ accounts: [saved] }));
  mocks.launch.mockRejectedValueOnce(new Error("浏览器启动失败"));
  mocks.update.mockRejectedValueOnce(new Error("服务端暂不可达"));
  expect(await bindAccount(input)).toMatchObject({ ok: false });
  expect(saved.autoDisabled).toBe(true);
  expect(mocks.add).toHaveBeenCalledWith(expect.objectContaining({ autoDisabled: true }));
  mocks.update.mockImplementation(async (_id, patch) => { Object.assign(saved, patch); });
  expect(await retryBindAccount("a")).toMatchObject({ ok: true, accountId: "a" });
  expect(mocks.launch).toHaveBeenCalledTimes(2);
  expect(mocks.login).toHaveBeenCalledOnce();
  expect(saved.autoDisabled).toBe(false);
});
it("登录成功但服务端启用失败时不能返回绑定成功", async () => {
  mocks.update.mockRejectedValueOnce(new Error("启用请求失败"));
  expect(await bindAccount(input)).toMatchObject({ ok: false, error: expect.stringContaining("启用请求失败") });
  expect(mocks.update).toHaveBeenCalledWith("a", expect.objectContaining({ autoDisabled: false }));
  expect(mocks.close).toHaveBeenCalledOnce();
});
