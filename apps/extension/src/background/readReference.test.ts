import { afterEach, describe, expect, it, vi } from "vitest";
import { readReferenceTab, referenceFavoritesUrl } from "./readReference";
import { REFERENCE_LIST_VERSION, type ReferenceListTask } from "../../../../packages/core/src/media/reference/reference-list";

const xhsAccount = "a".repeat(24);
const xhsTask: ReferenceListTask = {
  protocolVersion: REFERENCE_LIST_VERSION,
  taskId: "ref_test_1",
  platform: "xiaohongshu",
  expectedAccountId: xhsAccount,
  limit: 20,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("参考收藏读取", () => {
  it("生成小红书/抖音收藏页地址", () => {
    expect(referenceFavoritesUrl("xiaohongshu", xhsAccount)).toBe(
      `https://www.xiaohongshu.com/user/profile/${xhsAccount}?tab=fav&subTab=note`,
    );
    expect(referenceFavoritesUrl("douyin", "MS4wLjABAAAAref")).toBe(
      "https://www.douyin.com/user/self?from_tab_name=main&showTab=favorite_collection",
    );
  });

  it("空收藏返回合法空列表，并关闭本次打开的标签页", async () => {
    const tabs = {
      query: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: 11 }),
      get: vi.fn().mockResolvedValue({ status: "complete" }),
      sendMessage: vi.fn().mockResolvedValue({
        result: {
          items: [],
          loggedAccountId: xhsAccount,
          sourcePage: `https://www.xiaohongshu.com/user/profile/${xhsAccount}?tab=fav&subTab=note`,
          adapterVersion: "xhs-reference-1",
          capturedAt: Date.now(),
          loginState: "logged-in",
          empty: true,
        },
      }),
      update: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined),
    };
    vi.stubGlobal("chrome", { tabs });
    const result = await readReferenceTab(xhsTask);
    expect(result).toMatchObject({ platform: "xiaohongshu", sourceAccountId: xhsAccount, loggedAccountId: xhsAccount, items: [] });
    expect(tabs.create).toHaveBeenCalledWith({ url: referenceFavoritesUrl("xiaohongshu", xhsAccount), active: false });
    expect(tabs.remove).toHaveBeenCalledWith(11);
  });

  it("登录/身份问题保留标签页并给出可读错误", async () => {
    const tabs = {
      query: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: 12 }),
      get: vi.fn().mockResolvedValue({ status: "complete" }),
      sendMessage: vi.fn().mockResolvedValue({ error: "需要登录平台账号，请在打开的收藏页完成登录后重试", keepOpen: true }),
      update: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn(),
    };
    vi.stubGlobal("chrome", { tabs });
    await expect(readReferenceTab(xhsTask)).rejects.toThrow("登录");
    expect(tabs.update).toHaveBeenCalledWith(12, { active: true });
    expect(tabs.remove).not.toHaveBeenCalled();
  });

  it("协议/账号参数不合法时不打开标签页", async () => {
    const tabs = {
      query: vi.fn(), create: vi.fn(), get: vi.fn(), sendMessage: vi.fn(), update: vi.fn(), remove: vi.fn(),
    };
    vi.stubGlobal("chrome", { tabs });
    await expect(readReferenceTab({ ...xhsTask, protocolVersion: "reference-list-v1" as never })).rejects.toThrow("协议");
    await expect(readReferenceTab({ ...xhsTask, expectedAccountId: "bad" })).rejects.toThrow("账号标识");
    expect(tabs.create).not.toHaveBeenCalled();
  });
});
