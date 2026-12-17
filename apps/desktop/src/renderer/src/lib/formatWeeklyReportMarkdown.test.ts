import { describe, expect, it } from "vitest";
import type { WeeklyReview } from "@gravity/core";
import { buildWeeklyReportFilename, formatWeeklyReportMarkdown } from "./formatWeeklyReportMarkdown";

describe("formatWeeklyReportMarkdown", () => {
  it("输出包含方向、概览、观察与行动细则的完整 Markdown 周报", () => {
    const review: WeeklyReview = {
      id: "rev-1",
      weekStart: "2026-12-07",
      summary: "本周共发布 5 篇图文，小红书收藏率环比提升 18%。",
      findings: ["痛点提问型开头点击率高出均值 1.6 倍", "实拍对比图显著提升评论提问率"],
      decisions: [
        {
          action: "increase",
          target: "场景对比型图文",
          reason: "收藏转化稳定居前，适合继续放量。",
          priority: 1,
          timing: "下周二与周四晚 20:00",
          successCriterion: "单篇收藏率 >= 8%",
        },
        {
          action: "stop",
          target: "纯参数罗列长文",
          reason: "完读率持续低于均值。",
        },
      ],
      nextWeekFocus: "聚焦真实使用前后对比，把高收藏选题复制到抖音图文。",
      createdAt: Date.UTC(2026, 11, 13, 10, 0, 0),
    };

    const md = formatWeeklyReportMarkdown(review);
    expect(md).toContain("# 每周创作复盘（2026-12-07 起）");
    expect(md).toContain("## 这一周带走的方向");
    expect(md).toContain("> 聚焦真实使用前后对比，把高收藏选题复制到抖音图文。");
    expect(md).toContain("## 本周概览");
    expect(md).toContain("1. 痛点提问型开头点击率高出均值 1.6 倍");
    expect(md).toContain("### 1. 加大 · 场景对比型图文 [P1]");
    expect(md).toContain("- **执行时间**：下周二与周四晚 20:00");
    expect(md).toContain("- **完成标准**：单篇收藏率 >= 8%");
    expect(md).toContain("### 2. 停止 · 纯参数罗列长文");
  });

  it("生成的默认文件名过滤 Windows 非法路径字符", () => {
    expect(buildWeeklyReportFilename("2026-12-07")).toBe("每周创作复盘-2026-12-07.md");
    expect(buildWeeklyReportFilename("2026/12:07*?")).toBe("每周创作复盘-2026-12-07--.md");
    expect(buildWeeklyReportFilename("")).toBe("每周创作复盘.md");
  });
});
