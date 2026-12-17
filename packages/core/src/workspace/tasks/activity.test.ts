import { describe, expect, it } from "vitest";
import { buildActivityFeed, describeActivityTime, type ActivityInput } from "./activity";

/**
 * 时间线是**推导**出来的,不是记出来的 —— 所以它的错法不是"漏记",而是
 * 「把一件事说成两件」「给一个猜的时刻」「说了却点不回去」。这里逐条盯这三样。
 */

const T = (h: number) => new Date(`2026-09-28T${String(h).padStart(2, "0")}:00:00Z`).getTime();

function input(over: Partial<ActivityInput> = {}): ActivityInput {
  return {
    plan: {
      plan: { id: "plan_1", strategyId: "s1", startDate: "2026-09-01", days: 30, createdAt: T(1) },
      tasks: [{ id: "t1", planId: "plan_1", date: "2026-09-28", channel: "xiaohongshu", topic: "三个坑", status: "review" }],
    } as unknown as ActivityInput["plan"],
    ...over,
  };
}

describe("合成时间线", () => {
  it("倒序:最近的在最前", () => {
    const feed = buildActivityFeed(input({
      contents: [{ id: "c1", taskId: "t1", channel: "xiaohongshu", format: "note", variants: [{ id: "v1" }], usedAssetIds: [], createdAt: T(5) }],
      reviews: [{ id: "w1", weekStart: "2026-09-21", createdAt: T(9) }],
    } as unknown as Partial<ActivityInput>));
    expect(feed.map((i) => i.kind)).toEqual(["weekly-review", "content-generated", "plan-created"]);
  });

  it("内容带上选题与渠道,并能点回审核中心", () => {
    const [item] = buildActivityFeed(input({
      contents: [{ id: "c1", taskId: "t1", channel: "xiaohongshu", format: "note", variants: [{ id: "v1" }, { id: "v2" }], usedAssetIds: [], createdAt: T(5) }],
    } as unknown as Partial<ActivityInput>));
    expect(item.title).toContain("三个坑");
    expect(item.detail).toContain("小红书");
    expect(item.detail).toContain("2 个方案");
    expect(item.target).toMatchObject({ page: "review", contentId: "c1" });
  });

  /** 一条发布记录 + 它成功的那次尝试是同一件事;说两遍会让用户以为发了两次 */
  it("成功的尝试不重复进流,只有发布记录那一条", () => {
    const feed = buildActivityFeed(input({
      overview: [{ record: { id: "r1", channel: "zhihu", url: "https://zhuanlan.zhihu.com/p/1", publishedAt: T(7) }, task: { id: "t1", topic: "三个坑" }, latestMetric: null }],
      jobs: [{ id: "j1", taskId: "t1", channel: "zhihu", status: "published", createdAt: T(6), finishedAt: T(7), lastError: null }],
    } as unknown as Partial<ActivityInput>));
    expect(feed.filter((i) => i.kind === "published")).toHaveLength(1);
    expect(feed.some((i) => i.kind === "publish-failed")).toBe(false);
  });

  it("失败的尝试要进流,带原因,并能点回台账", () => {
    const [item] = buildActivityFeed(input({
      jobs: [{ id: "j1", taskId: "t1", channel: "zhihu", status: "failed_abandoned", createdAt: T(6), finishedAt: T(8), lastError: "未确认平台已接收提交" }],
    } as unknown as Partial<ActivityInput>));
    expect(item.kind).toBe("publish-failed");
    expect(item.title).toContain("三个坑");
    expect(item.detail).toContain("未确认");
    expect(item.target).toMatchObject({ page: "queue", taskId: "t1" });
  });

  /** 「采集到数据」但一个数字都没有,要说清 —— 否则它看起来像一次有效采集 */
  it("采集条目:有数字就列数字,没有就直说没读到", () => {
    const withNums = buildActivityFeed(input({
      overview: [{ record: { id: "r1", channel: "xiaohongshu", url: "u", publishedAt: T(2) }, task: { id: "t1", topic: "三个坑" }, latestMetric: { id: "m1", publishRecordId: "r1", capturedAt: T(8), views: 1200, likes: 30 } }],
    } as unknown as Partial<ActivityInput>)).find((i) => i.kind === "metrics-captured");
    expect(withNums?.detail).toContain("阅读 1200");
    expect(withNums?.detail).toContain("赞 30");

    const empty = buildActivityFeed(input({
      overview: [{ record: { id: "r1", channel: "xiaohongshu", url: "u", publishedAt: T(2) }, task: null, latestMetric: { id: "m1", publishRecordId: "r1", capturedAt: T(8) } }],
    } as unknown as Partial<ActivityInput>)).find((i) => i.kind === "metrics-captured");
    expect(empty?.detail).toBe("这次没读到可用数字");
  });

  /** 不编时间:没有时间戳的一律不进流 */
  it("缺时间戳的条目不进流", () => {
    const feed = buildActivityFeed({
      contents: [{ id: "c1", channel: "zhihu", format: "article", variants: [], usedAssetIds: [], createdAt: 0 }],
      accounts: [{ id: "a1", displayName: "我的号", channel: "zhihu", lastStatsSyncAt: null }],
      reviews: [{ id: "w1", weekStart: "2026-09-21" }],
    } as unknown as ActivityInput);
    expect(feed).toEqual([]);
  });

  /** 先合并排序再截断:否则内容一多,唯一一次发布会被整体挤掉 */
  it("limit 截的是结果,不是某一类", () => {
    const contents = Array.from({ length: 30 }, (_, i) => ({
      id: `c${i}`, taskId: "t1", channel: "xiaohongshu", format: "note", variants: [], usedAssetIds: [], createdAt: T(2) + i,
    }));
    const feed = buildActivityFeed(input({
      contents,
      overview: [{ record: { id: "r1", channel: "zhihu", url: "u", publishedAt: T(20) }, task: { id: "t1", topic: "三个坑" }, latestMetric: null }],
    } as unknown as Partial<ActivityInput>), 5);
    expect(feed).toHaveLength(5);
    expect(feed[0].kind).toBe("published");
  });

  it("什么都没有时是空数组(由界面决定怎么说空态)", () => {
    expect(buildActivityFeed({})).toEqual([]);
  });
});

describe("相对时间", () => {
  const now = T(12);
  it.each([
    [now - 30_000, "刚刚"],
    [now - 5 * 60_000, "5 分钟前"],
    [now - 3 * 3_600_000, "3 小时前"],
    [now - 2 * 86_400_000, "2 天前"],
  ])("%i → %s", (at, expected) => {
    expect(describeActivityTime(at, now)).toBe(expected);
  });

  it("超过一周给具体日期", () => {
    expect(describeActivityTime(new Date("2026-09-01T10:00:00Z").getTime(), now)).toMatch(/9月1日/);
  });

  /** 时钟回拨 / 服务端时间略快时不能出现「-3 分钟前」 */
  it("未来的时间不显示负数", () => {
    expect(describeActivityTime(now + 60_000, now)).toBe("刚刚");
  });
});
