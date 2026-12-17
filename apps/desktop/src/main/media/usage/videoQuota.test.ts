import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 取数策略本身在 dailyQuota.ts(由 imageQuota.test.ts 覆盖);这里只钉**视频特有的那几项**:
// 字段名、缓存键、兜底值。这三处一错,视频额度会悄悄用上图片的数。
vi.mock("../../apiClient", () => ({
  apiMode: vi.fn(),
  apiV1: { getSubscription: vi.fn(), getBillingPlans: vi.fn() },
}));
vi.mock("../../storage", () => ({ getSetting: vi.fn(), setSetting: vi.fn() }));

import { apiMode, apiV1 } from "../../apiClient";
import { getSetting, setSetting } from "../../storage";
import { FALLBACK_DAILY_QUOTA, VIDEO_QUOTA_CACHE_KEY, describeQuotaSource, loadVideoQuota } from "./videoQuota";

const apiModeMock = apiMode as unknown as ReturnType<typeof vi.fn>;
const getSubscriptionMock = apiV1.getSubscription as unknown as ReturnType<typeof vi.fn>;
const getBillingPlansMock = apiV1.getBillingPlans as unknown as ReturnType<typeof vi.fn>;
const getSettingMock = getSetting as unknown as ReturnType<typeof vi.fn>;
const setSettingMock = setSetting as unknown as ReturnType<typeof vi.fn>;

describe("loadVideoQuota —— 只用视频那一份数", () => {
  beforeEach(() => {
    apiModeMock.mockReset();
    getSubscriptionMock.mockReset();
    getBillingPlansMock.mockReset();
    getSettingMock.mockReset();
    setSettingMock.mockReset();
    apiModeMock.mockReturnValue(true);
    getSettingMock.mockReturnValue(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("取的是 videoDailyQuota 字段,不是图片那个(同一份权益对象里两个数)", async () => {
    getSubscriptionMock.mockResolvedValue({ ok: true, plan: "pro" });
    getBillingPlansMock.mockResolvedValue({
      ok: true,
      items: [
        {
          id: "pro",
          entitlements: { maxProfiles: 3, maxAccounts: 5, monthlyPublishLimit: 60, imageDailyQuota: 12, videoDailyQuota: 4 },
        },
      ],
    });

    expect((await loadVideoQuota()).dailyQuota).toBe(4);
  });

  it("缓存写到自己的键上 —— 不会覆盖图片额度的缓存", async () => {
    getSubscriptionMock.mockResolvedValue({ ok: true, plan: "pro" });
    getBillingPlansMock.mockResolvedValue({
      ok: true,
      items: [{ id: "pro", entitlements: { imageDailyQuota: 12, videoDailyQuota: 4 } }],
    });

    await loadVideoQuota();

    expect(setSettingMock).toHaveBeenCalledWith(
      VIDEO_QUOTA_CACHE_KEY,
      JSON.stringify({ dailyQuota: 4, planId: "pro" }),
    );
  });

  it("拿不到 + 没缓存 → 兜底 1 条(视频单条成本高,兜底比图片更紧)", async () => {
    getSubscriptionMock.mockRejectedValue(new Error("offline"));
    expect(await loadVideoQuota()).toEqual({ dailyQuota: FALLBACK_DAILY_QUOTA, planId: null, source: "fallback" });
    expect(FALLBACK_DAILY_QUOTA).toBe(1);
  });

  it("超限文案用「条」这个量词(不写成「张」)", () => {
    const text = describeQuotaSource({ dailyQuota: 1, planId: null, source: "fallback" });
    expect(text).toContain("条/天");
  });
});
