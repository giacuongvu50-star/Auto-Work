import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 两个模块都 mock 掉:这里测的是**取数优先级**,不碰网络、不碰真 settings 表。
vi.mock("../../apiClient", () => ({
  apiMode: vi.fn(),
  apiV1: { getSubscription: vi.fn(), getBillingPlans: vi.fn() },
}));
vi.mock("../../storage", () => ({
  getSetting: vi.fn(),
  setSetting: vi.fn(),
}));

import { apiMode, apiV1 } from "../../apiClient";
import { getSetting, setSetting } from "../../storage";
import { FALLBACK_DAILY_QUOTA, IMAGE_QUOTA_CACHE_KEY, describeQuotaSource, loadImageQuota } from "./imageQuota";

const apiModeMock = apiMode as unknown as ReturnType<typeof vi.fn>;
const getSubscriptionMock = apiV1.getSubscription as unknown as ReturnType<typeof vi.fn>;
const getBillingPlansMock = apiV1.getBillingPlans as unknown as ReturnType<typeof vi.fn>;
const getSettingMock = getSetting as unknown as ReturnType<typeof vi.fn>;
const setSettingMock = setSetting as unknown as ReturnType<typeof vi.fn>;

/** 造一份 /billing/plans 的返回:pro 档 12 张/天 */
function plansWithProDaily(daily: number | undefined) {
  return {
    ok: true,
    items: [
      { id: "free", entitlements: { maxProfiles: 1, maxAccounts: 2, monthlyPublishLimit: 15, imageDailyQuota: 3 } },
      {
        id: "pro",
        entitlements:
          daily === undefined
            ? { maxProfiles: 3, maxAccounts: 5, monthlyPublishLimit: 60 } // 老服务端:没有这个字段
            : { maxProfiles: 3, maxAccounts: 5, monthlyPublishLimit: 60, imageDailyQuota: daily },
      },
    ],
  };
}

/**
 * 图片额度的取数优先级(2026-09-22,见 docs/30-plan-entitlements.md §5.4)。
 *
 * 这个文件盯的是**「额度是从哪来的」** —— 因为它决定用户被拦时看到的解释,也决定了
 * 断网时到底放行还是兜底。三条路径每一条都不能退化:
 *   服务端 → 缓存 → 免费档兜底(**断网不等于无限额**)
 */
describe("loadImageQuota —— 取数优先级", () => {
  beforeEach(() => {
    apiModeMock.mockReset();
    getSubscriptionMock.mockReset();
    getBillingPlansMock.mockReset();
    getSettingMock.mockReset();
    setSettingMock.mockReset();
    apiModeMock.mockReturnValue(true);
    getSettingMock.mockReturnValue(null); // 默认没有缓存
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("服务端正常 → 按用户档位取生效额度,并写入缓存", async () => {
    getSubscriptionMock.mockResolvedValue({ ok: true, plan: "pro" });
    getBillingPlansMock.mockResolvedValue(plansWithProDaily(12));

    const quota = await loadImageQuota();

    expect(quota).toEqual({ dailyQuota: 12, planId: "pro", source: "server" });
    // 缓存要写:下次断网时才有东西可退
    expect(setSettingMock).toHaveBeenCalledWith(
      IMAGE_QUOTA_CACHE_KEY,
      JSON.stringify({ dailyQuota: 12, planId: "pro" }),
    );
  });

  it("服务端值合法为 0 → 就是 0(不许被当成「没拿到」而退到兜底)", async () => {
    // 0 是**有效**额度:管理员把某档改成 0 = 这一档不许生成。退到兜底会让它变成 3。
    getSubscriptionMock.mockResolvedValue({ ok: true, plan: "pro" });
    getBillingPlansMock.mockResolvedValue(plansWithProDaily(0));

    expect((await loadImageQuota()).dailyQuota).toBe(0);
  });

  it("服务端拉失败 → 退到缓存(按上次同步到的额度),不写缓存", async () => {
    getSubscriptionMock.mockRejectedValue(new Error("fetch failed"));
    getSettingMock.mockReturnValue(JSON.stringify({ dailyQuota: 30, planId: "plus" }));

    const quota = await loadImageQuota();

    expect(quota).toEqual({ dailyQuota: 30, planId: "plus", source: "cache" });
    expect(setSettingMock).not.toHaveBeenCalled();
  });

  it("从没拉到过 + 拉失败 → 免费档兜底(**断网不等于无限额**)", async () => {
    getSubscriptionMock.mockRejectedValue(new Error("fetch failed"));
    getSettingMock.mockReturnValue(null);

    const quota = await loadImageQuota();

    expect(quota).toEqual({ dailyQuota: FALLBACK_DAILY_QUOTA, planId: null, source: "fallback" });
  });

  it("本地模式(没配服务端地址)→ 不请求服务端,直接兜底", async () => {
    apiModeMock.mockReturnValue(false);

    const quota = await loadImageQuota();

    expect(getSubscriptionMock).not.toHaveBeenCalled();
    expect(quota.source).toBe("fallback");
  });

  it("老服务端没有 imageDailyQuota 字段 → 兜底(而不是当成 0 把人卡死)", async () => {
    getSubscriptionMock.mockResolvedValue({ ok: true, plan: "pro" });
    getBillingPlansMock.mockResolvedValue(plansWithProDaily(undefined));

    expect((await loadImageQuota()).source).toBe("fallback");
  });

  it("用户档位已下架(不在 /billing/plans 的返回里)→ 兜底,不当成 0", async () => {
    getSubscriptionMock.mockResolvedValue({ ok: true, plan: "studio" });
    getBillingPlansMock.mockResolvedValue(plansWithProDaily(12));

    expect((await loadImageQuota()).source).toBe("fallback");
  });

  it("缓存脏了(坏 JSON)→ 当没有缓存,兜底不抛", async () => {
    getSubscriptionMock.mockRejectedValue(new Error("boom"));
    getSettingMock.mockReturnValue("{broken");

    expect((await loadImageQuota()).source).toBe("fallback");
  });

  it("负数 / NaN 这类脏值当「没拿到」处理(不写进缓存)", async () => {
    getSubscriptionMock.mockResolvedValue({ ok: true, plan: "pro" });
    getBillingPlansMock.mockResolvedValue(plansWithProDaily(-5));

    expect((await loadImageQuota()).source).toBe("fallback");
    expect(setSettingMock).not.toHaveBeenCalled();
  });
});

describe("describeQuotaSource —— 被拦时如实说明额度是哪来的", () => {
  it("三种来源各说各的,兜底那条要讲清「还没同步到你的档位」", () => {
    const server = describeQuotaSource({ dailyQuota: 12, planId: "pro", source: "server" });
    const cache = describeQuotaSource({ dailyQuota: 12, planId: "pro", source: "cache" });
    const fallback = describeQuotaSource({ dailyQuota: 3, planId: null, source: "fallback" });

    expect(server).toContain("pro");
    expect(cache).toContain("服务端");
    expect(fallback).toContain("免费档");
    // 三者互不相同:文案要是同一个,用户就看不出「该去查网络还是该去升级」
    expect(new Set([server, cache, fallback]).size).toBe(3);
  });
});
