import { describe, expect, it } from "vitest";
import { OVERVIEW_LABELS, parseOverviewSample, validateCreatorOverview } from "./creator-overview";
import { parseVisibleCount } from "../../collection/accounts/collection";

/**
 * 账号周期统计快照的校验。
 *
 * 这份契约原先的形状是**照小红书写死的**,两处硬编码让知乎的快照一律被判不合法
 * (2026-09-23 发现):
 * - `sourceAccountId` 要求 24 位 hex —— 知乎的 slug 是 `77-83-6-35-27`
 * - 周期原文要求「统计周期 MM-DD 至 MM-DD」—— 知乎页面用的是「近30日」
 */
function metrics(values: Record<string, string> = {}) {
  return Object.fromEntries(
    (Object.keys(OVERVIEW_LABELS) as (keyof typeof OVERVIEW_LABELS)[]).map((k) => [k, parseOverviewSample(k, values[k] ?? null)]),
  );
}
/**
 * 周期结束日取「8 天前」而不是写死某个日期:契约要求 `周期结束 ≤ capturedAt + 8h`
 * 且 `capturedAt` 不能是未来 —— 写死日期的话这份测试会在某天突然变红,而那是测试
 * 自己的问题、不是校验的问题。
 */
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const capturedAt = Date.now() - 3600_000;
const end = new Date(capturedAt - 8 * 86_400_000);
const start = new Date(end.getTime() - 29 * 86_400_000);

const xhs = {
  channel: "xiaohongshu" as const,
  sourceAccountId: "a".repeat(24),
  capturedAt,
  period: { start: ymd(start), end: ymd(end), days: 30 as const, rawText: `统计周期 ${ymd(start).slice(5)} 至 ${ymd(end).slice(5)}` },
  combinedLikesFavorites: parseVisibleCount("12"),
  metrics: metrics({ views: "1,234" }),
};
const zhihu = {
  channel: "zhihu" as const,
  sourceAccountId: "77-83-6-35-27",
  capturedAt,
  period: { start: ymd(start), end: ymd(end), days: 30 as const, rawText: "近30日" },
  combinedLikesFavorites: parseVisibleCount(null),
  metrics: metrics({ views: "0" }),
};

describe("账号总体快照的渠道泛化", () => {
  it("小红书与知乎的快照各按各的判据过", () => {
    expect(() => validateCreatorOverview(xhs)).not.toThrow();
    expect(() => validateCreatorOverview(zhihu)).not.toThrow();
  });

  it("账号 id 的形状按渠道判 —— 小红书收不下的知乎 slug 现在能过,但别处的仍然拒", () => {
    // 这条锁的正是那个 bug:原先写死 24 位 hex,知乎的 slug 直接被判不合法
    expect(() => validateCreatorOverview({ ...xhs, sourceAccountId: "77-83-6-35-27" })).toThrow();
    // 反方向**不能**断言拒:知乎的 slug 形状(字母数字下划线连字符)是 hex 的超集,
    // 24 位 hex 在它规则下本来就合法。这不是校验漏了,是两种形状本身的包含关系 ——
    // 硬要它拒就只能给知乎也加上「不能是纯 hex」这种没有依据的规则。
    expect(() => validateCreatorOverview({ ...zhihu, sourceAccountId: "a".repeat(24) })).not.toThrow();
  });

  it("周期原文的形态也按渠道判", () => {
    // 知乎页面上没有「统计周期 X 至 Y」那句话;反过来小红书也不该收「近30日」
    expect(() => validateCreatorOverview({ ...zhihu, period: { ...zhihu.period, rawText: "统计周期 08-25 至 09-23" } })).toThrow();
    expect(() => validateCreatorOverview({ ...xhs, period: { ...xhs.period, rawText: "近30日" } })).toThrow();
  });

  it("没有周期统计的渠道直接拒,而不是拿小红的规则去套", () => {
    expect(() => validateCreatorOverview({ ...zhihu, channel: "bilibili" })).toThrow();
    expect(() => validateCreatorOverview({ ...zhihu, channel: "douyin" })).toThrow();
  });

  it("缺 channel 一律拒 —— 没法判形状就没法校验", () => {
    const { channel: _drop, ...withoutChannel } = zhihu;
    expect(() => validateCreatorOverview(withoutChannel)).toThrow();
  });

  it("指标必须 13 项齐全,且全部为空时拒(等于什么都没读到)", () => {
    // 全部 rawText 为 null → value 全 null → 没有一项可用
    expect(() => validateCreatorOverview({ ...zhihu, metrics: metrics() })).toThrow();
  });
});
