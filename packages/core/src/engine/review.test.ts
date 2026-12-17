import { describe, expect, it } from "vitest";
import { buildWeekFunnel, type WeekDataSnapshot } from "./review";

/**
 * `buildWeekFunnel` —— 把回填指标按渠道汇成「曝光 → 点击 → 注册」的承接数据
 * (2026-09-21 转化归因并入周报后新增)。
 *
 * 这份测试的重点不是算得对不对(算术很平凡),而是**缺数据时的口径**:
 * 把「这周没回填」当成「转化成 0」会让周报得出完全相反的结论 —— 那是这条链路最贵的错法。
 */

type Published = WeekDataSnapshot["published"];

const item = (channel: string, metrics?: Record<string, number | string | undefined>): Published[number] => ({
  date: "2026-09-21",
  channel,
  topic: "选题",
  url: "https://example.com",
  metrics,
});

describe("buildWeekFunnel:按渠道汇总", () => {
  it("同渠道累加,不同渠道分开", () => {
    const rows = buildWeekFunnel([
      item("xiaohongshu", { views: 1000, clicks: 50, signups: 5, likes: 30 }),
      item("xiaohongshu", { views: 2000, clicks: 100, signups: 10, likes: 70 }),
      item("zhihu", { views: 500, clicks: 5, signups: 1 }),
    ]);

    expect(rows).toHaveLength(2);
    const xhs = rows.find((r) => r.channel === "xiaohongshu")!;
    expect(xhs).toMatchObject({ items: 2, views: 3000, clicks: 150, signups: 15, engagement: 100 });
    // 比率保留 4 位
    expect(xhs.clickRate).toBeCloseTo(0.05);
    expect(xhs.signupRate).toBeCloseTo(0.005);

    const zhihu = rows.find((r) => r.channel === "zhihu")!;
    expect(zhihu).toMatchObject({ items: 1, views: 500, clicks: 5, engagement: 0 });
  });

  it("互动是赞 / 藏 / 评 / 分享之和,只有有值的才加", () => {
    const [row] = buildWeekFunnel([item("xiaohongshu", { likes: 10, favorites: 3, comments: 2, shares: 5 })]);
    expect(row.engagement).toBe(20);
    const [partial] = buildWeekFunnel([item("xiaohongshu", { likes: 10 })]);
    expect(partial.engagement).toBe(10); // 其余字段缺失 → 不当作 0 之外的任何事,就是不参与
  });
});

describe("buildWeekFunnel:缺数据时的口径(最贵的错法)", () => {
  it("没回填的字段**不计入**合计,并单独给出样本数", () => {
    const [row] = buildWeekFunnel([
      item("xiaohongshu", { views: 1000, clicks: 10 }),
      item("xiaohongshu", { views: 500 }), // 这条没填 clicks
    ]);

    expect(row.views).toBe(1500);
    expect(row.clicks).toBe(10); // 不是 10,更不是 0
    expect(row.clickSamples).toBe(1); // 只有 1 条有 clicks —— 模型据此知道样本不足
    expect(row.viewsSamples).toBe(2);
    expect(row.signupSamples).toBe(0);
  });

  it("完全没有指标(未回填)的条目 → 只计入 items,不污染比率", () => {
    const [row] = buildWeekFunnel([item("xiaohongshu", { views: 1000, clicks: 100 }), item("xiaohongshu")]);
    expect(row.items).toBe(2);
    expect(row.viewsSamples).toBe(1);
    expect(row.clickRate).toBeUndefined(); // 样本覆盖不完整，不把已知子集的比率当整体比率。
  });

  it("没有曝光数 → 比率**省略**,不写 0(写 0 会被读成「测出来是 0」)", () => {
    const [row] = buildWeekFunnel([item("xiaohongshu", { likes: 10, clicks: 3 })]);
    expect(row.clickRate).toBeUndefined();
    expect(row.signupRate).toBeUndefined();
    expect("clickRate" in row).toBe(false); // 连键都不出现
  });

  it("曝光为 0(有值但为 0)→ 同样不给比率", () => {
    const [row] = buildWeekFunnel([item("xiaohongshu", { views: 0, clicks: 0 })]);
    expect(row.clickRate).toBeUndefined();
  });

  it("空列表 → 空数组,不编造渠道", () => {
    expect(buildWeekFunnel([])).toEqual([]);
  });
});

describe("buildWeekFunnel:指标值容错", () => {
  it("数字字符串也认(回填偶有字符串)", () => {
    const [row] = buildWeekFunnel([item("xiaohongshu", { views: "1000", clicks: "25", likes: "10" })]);
    expect(row).toMatchObject({ views: 1000, clicks: 25, engagement: 10 });
    expect(row.clickRate).toBeCloseTo(0.025);
  });

  it("非数字(空串 / 文字)→ 当作缺值,不是 0", () => {
    const [row] = buildWeekFunnel([item("xiaohongshu", { views: 1000, clicks: "", likes: "很多" })]);
    expect(row.clicks).toBe(0);
    expect(row.clickSamples).toBe(0); // 关键:没被算作一个"有值"的样本
    expect(row.engagement).toBe(0);
  });
});
