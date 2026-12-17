import { describe, expect, it } from "vitest";
import { bilibiliPeriodFromText, douyinPeriodFromText } from "./creator-period";

describe("账号周期数据解析", () => {
  it("抖音只采日期明确的账号总览，保留精确零和缺失值", () => {
    const snapshot = douyinPeriodFromText("统计周期：2026.09.30-2026.10.06\n账号总览\n近7日\n播放量\n100\n作品点赞\n0\n互动管理", "MS4wLjABAAAAabcdefghijklmnop");
    expect(snapshot?.period).toMatchObject({ start: "2026-09-30", end: "2026-10-06", days: 7 });
    expect(snapshot?.metrics.views.value).toBe(100);
    expect(snapshot?.metrics.likes.value).toBe(0);
    expect(snapshot?.metrics.comments.value).toBeNull();
  });

  it("B 站按页面更新日期和近 7 天计算区间，不混入收益区", () => {
    const snapshot = bilibiliPeriodFromText("核心数据概览\n更新至10月6日\n时间选择\n近7天\n播放量\n123\n点赞\n0\n收益数据\n播放量\n999", "12345678", Date.parse("2026-10-07T00:00:00Z"));
    expect(snapshot?.period).toMatchObject({ start: "2026-09-30", end: "2026-10-06", days: 7 });
    expect(snapshot?.metrics.views.value).toBe(123);
    expect(snapshot?.metrics.likes.value).toBe(0);
  });

  it("无周期或播放量不唯一时不制造快照", () => {
    expect(douyinPeriodFromText("粉丝\n100", "MS4wLjABAAAAabcdefghijklmnop")).toBeNull();
    expect(bilibiliPeriodFromText("核心数据概览\n更新至10月6日\n时间选择\n近7天\n播放量\n1\n播放量\n2", "12345678", Date.parse("2026-10-07T00:00:00Z"))).toBeNull();
  });
});
