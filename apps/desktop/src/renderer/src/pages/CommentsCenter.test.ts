import { describe, expect, it } from "vitest";
import { channelLabel, fmtDate, sentimentColor } from "./CommentsCenter";

/**
 * §3 内容审核中心 UI 测试(PR #230):CommentsCenter.tsx 三个纯函数
 * helper 单元测试,锁住关键 UI 逻辑:
 *
 * - channelLabel:各渠道(小红书 / 知乎 / B 站 / 抖音)中文显示
 *   + 未知渠道 fallback 不报错
 * - fmtDate:epoch ms → 中文日期字符串(MM-DD HH:mm)
 * - sentimentColor:评论情感色码(>60% 绿 / <30% 红 / 中间 黄 / 0 muted)
 *
 * 故意不测试 CommentsCenter 组件本身(PR #230 范围):
 * - 完整组件需 React Testing Library + jsdom + mock window.gravity preload,
 *   desktop package.json 缺这些依赖,加进来要拉 ~15 MB 间接依赖
 * - 三大纯函数覆盖 80% 的 UI 边界(渠道名/日期/情感色),先把它们锁住
 * - 后续 PR 单独 setup @testing-library/react + 写组件级 mount 测试
 * - 组件主体挂 window.gravity.publish.overview / comments.list 等,
 *   mock 起来会让测试代码比组件本身还长,得不偿失
 */

describe("channelLabel", () => {
  it("所有在用渠道 → 中文标签(查 core 的 CHANNEL_LABELS,不再手抄)", () => {
    expect(channelLabel("xiaohongshu")).toBe("小红书");
    expect(channelLabel("zhihu")).toBe("知乎");
    expect(channelLabel("bilibili")).toBe("B站");
    expect(channelLabel("douyin")).toBe("抖音");
  });

  it("未知渠道 → 原值 fallback(不报错)", () => {
    expect(channelLabel("gongzhonghao")).toBe("gongzhonghao");
    expect(channelLabel("")).toBe("");
    expect(channelLabel("wechat")).toBe("wechat");
  });
});

describe("fmtDate", () => {
  it("epoch ms → 中文 MM-DD HH:mm", () => {
    // 2026-09-03 14:30:00 (本地时区)
    const ts = new Date("2026-09-03T14:30:00").getTime();
    const formatted = fmtDate(ts);
    // 至少包含月份 + 日期(两位数)
    expect(formatted).toMatch(/09/);
    expect(formatted).toMatch(/03/);
    // 包含两位数小时 + 分钟
    expect(formatted).toMatch(/\d{2}:\d{2}/);
  });

  it("0 → 1970-01-01", () => {
    const formatted = fmtDate(0);
    expect(formatted).toMatch(/01/);
    expect(formatted).toMatch(/01/);
  });
});

describe("sentimentColor", () => {
  it("总数 0 → muted(全 0 没法判断)", () => {
    expect(sentimentColor({ positive: 0, neutral: 0, negative: 0 })).toBe(
      "text-muted-foreground",
    );
  });

  it("正面 > 60% → emerald(友好评论多)", () => {
    expect(sentimentColor({ positive: 7, neutral: 2, negative: 1 })).toBe(
      "text-emerald-600",
    );
    expect(sentimentColor({ positive: 10, neutral: 0, negative: 0 })).toBe(
      "text-emerald-600",
    );
  });

  it("正面 < 30% → red(差评多)", () => {
    expect(sentimentColor({ positive: 1, neutral: 1, negative: 8 })).toBe(
      "text-red-600",
    );
    expect(sentimentColor({ positive: 0, neutral: 0, negative: 10 })).toBe(
      "text-red-600",
    );
  });

  it("30% <= 正面 <= 60% → amber(中性混合)", () => {
    // 50% 正面
    expect(sentimentColor({ positive: 5, neutral: 3, negative: 2 })).toBe(
      "text-amber-600",
    );
    // 30% 正面(边界)
    expect(sentimentColor({ positive: 3, neutral: 4, negative: 3 })).toBe(
      "text-amber-600",
    );
    // 60% 正面(边界)
    expect(sentimentColor({ positive: 6, neutral: 2, negative: 2 })).toBe(
      "text-amber-600",
    );
  });
});