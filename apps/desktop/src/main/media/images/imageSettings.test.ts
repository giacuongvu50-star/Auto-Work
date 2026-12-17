import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 必须 inline vi.fn() —— factory 不能引用顶层变量(vitest hoist 会把 factory
// 提到 import 之前,顶层变量还没初始化 → TDZ)。下面的 const 都用 .getMockImpl
// 拿回 mock 函数引用做 reset / 调用次数断言。
vi.mock("../../storage", () => ({
  getSetting: vi.fn(),
  setSetting: vi.fn(),
  deleteSetting: vi.fn(),
  initStorage: vi.fn(),
}));

import { IMAGE_USAGE_KEYS, getUsageToday, imagesUsedToday, recordUsage, usageOf } from "./imageSettings";
import * as storage from "../../storage";

const getSettingMock = storage.getSetting as unknown as ReturnType<typeof vi.fn>;
const setSettingMock = storage.setSetting as unknown as ReturnType<typeof vi.fn>;

/**
 * 图片生成的**当日用量记账**(2026-09-22 重写)。
 *
 * 这个文件原先还测一套本地档位(basic / pro)与按模型的配额表 —— 那套在 2026-09-22 删了:
 * 档位键 `image_tier` 从来没有人写过,永远是默认值,闸门等于不存在。现在额度由服务端的
 * 档位权益下发(`imageQuota.ts`),本地只剩「今天已经生成了几张」这一个事实。
 *
 * 覆盖:
 * - 用量 JSON 容错(损坏 / 非对象 / 非数字 → 返空 / 降级)
 * - recordUsage 累加 + 按模型分开 + floor
 * - **imagesUsedToday 是闸门看的总数**(额度按档位给一个总张数,不分模型)
 * - key 带日期(隔天自动失效)
 */
describe("imageSettings —— 当日用量", () => {
  beforeEach(() => {
    getSettingMock.mockReset();
    setSettingMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("getUsageToday 空 → 返 {}", () => {
    getSettingMock.mockReturnValue(null);
    expect(getUsageToday()).toEqual({});
  });

  it("getUsageToday 损坏 JSON → 返 {} 不抛", () => {
    getSettingMock.mockReturnValue("{broken");
    expect(getUsageToday()).toEqual({});
  });

  it("getUsageToday 非对象 JSON → 返 {} (数组也不行)", () => {
    getSettingMock.mockReturnValue("[1,2,3]");
    expect(getUsageToday()).toEqual({});
  });

  it("getUsageToday 含负数 / 非数字 → 过滤掉", () => {
    getSettingMock.mockReturnValue(
      JSON.stringify({ "image-01": 2, mock: -1, x: "abc", y: null, z: 1.5 }),
    );
    expect(getUsageToday()).toEqual({ "image-01": 2, z: 1 });
  });

  it("recordUsage 累加 1,且写在**带今天日期**的键上(隔天自动失效,无需清理)", () => {
    getSettingMock.mockReturnValue(JSON.stringify({ "image-01": 2 }));
    recordUsage("image-01");

    expect(setSettingMock).toHaveBeenCalledTimes(1);
    const key = setSettingMock.mock.calls[0]?.[0] as string;
    const written = setSettingMock.mock.calls[0]?.[1] as string;
    expect(key).toMatch(/^image_usage_\d{4}-\d{2}-\d{2}$/);
    // 日期按**本地时区**算(不是 toISOString 的 UTC)—— 用户眼里的「今天」是他本地的今天
    const d = new Date();
    const localDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(key).toBe(`${IMAGE_USAGE_KEYS.usagePrefix}${localDate}`);
    expect(JSON.parse(written)).toEqual({ "image-01": 3 });
  });

  it("recordUsage 模型未存在过 → 创建 entry,初始值 1", () => {
    getSettingMock.mockReturnValue(null);
    recordUsage("image-01-live");
    expect(JSON.parse(setSettingMock.mock.calls[0]?.[1] as string)).toEqual({ "image-01-live": 1 });
  });

  it("recordUsage 跨模型独立累加(两档分开记账,便于回看额度花在哪)", () => {
    getSettingMock.mockReturnValue(JSON.stringify({ "image-01": 1, "image-01-live": 2 }));
    recordUsage("image-01-live");
    expect(JSON.parse(setSettingMock.mock.calls[0]?.[1] as string)).toEqual({
      "image-01": 1,
      "image-01-live": 3,
    });
  });

  it("recordUsage 用量取 floor(防 JS 浮点把 3.7 写成 3.7000000000000002)", () => {
    getSettingMock.mockReturnValue(JSON.stringify({ "image-01": 3.7 }));
    recordUsage("image-01");
    expect(JSON.parse(setSettingMock.mock.calls[0]?.[1] as string)).toEqual({ "image-01": 4 });
  });

  it("usageOf 读当前模型已用次数,没记过的模型是 0", () => {
    getSettingMock.mockReturnValue(JSON.stringify({ "image-01": 5 }));
    expect(usageOf("image-01")).toBe(5);
    expect(usageOf("image-01-live")).toBe(0); // 今天还没用它生成过
  });

  it("imagesUsedToday 是**跨模型求和** —— 闸门比的是它", () => {
    getSettingMock.mockReturnValue(JSON.stringify({ "image-01": 2, "image-01-live": 3 }));
    expect(imagesUsedToday()).toBe(5);
  });

  it("imagesUsedToday 空 → 0(不是 NaN)", () => {
    getSettingMock.mockReturnValue(null);
    expect(imagesUsedToday()).toBe(0);
  });
});
