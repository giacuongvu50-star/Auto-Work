import { describe, expect, it } from "vitest";
import type { MediaAccount } from "@gravity/core";
import type { OverviewItem } from "@/components/data/MetricRow";
import { buildDataCenterCsv, buildDataCenterCsvFilename, escapeCsvCell } from "./formatDataCenterCsv";

describe("formatDataCenterCsv", () => {
  it("正确转义逗号、引号与潜在表格公式注入，同时保留合法负数", () => {
    expect(escapeCsvCell('标题含,逗号和"引号"')).toBe('"标题含,逗号和""引号"""');
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+1+1")).toBe("'+1+1");
    expect(escapeCsvCell(-12)).toBe("-12");
    expect(escapeCsvCell(null)).toBe("");
  });

  it("输出带 UTF-8 BOM 与 CRLF 换行的完整明细 CSV", () => {
    const accounts: MediaAccount[] = [
      {
        id: "acc-1",
        profileId: "p1",
        channel: "xiaohongshu",
        displayName: "引力测试号",
        status: "connected",
        createdAt: 1,
      } as unknown as MediaAccount,
    ];
    const items = [
      {
        record: {
          id: "rec-1",
          taskId: "t-1",
          channel: "xiaohongshu",
          accountId: "acc-1",
          title: "秋季咖啡分享",
          url: "https://xhs.example/1",
          publishedAt: Date.UTC(2026, 11, 10, 8, 30),
        },
        task: { topic: "秋季手冲, 实测" },
        latestMetric: {
          views: 3200,
          likes: 180,
          comments: 24,
          favorites: 95,
          capturedAt: Date.UTC(2026, 11, 11, 9, 0),
        },
      },
    ] as unknown as OverviewItem[];

    const csv = buildDataCenterCsv(items, accounts);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("作品标题,渠道,账号,发布时间,阅读/播放,点赞,评论,收藏,作品链接,最近采集时间\r\n");
    expect(csv).toContain('"秋季手冲, 实测",小红书,引力测试号,');
    expect(csv).toContain(",3200,180,24,95,https://xhs.example/1,");
  });

  it("生成的默认文件名过滤 Windows 非法路径字符", () => {
    const now = new Date(2026, 11, 15);
    expect(buildDataCenterCsvFilename("小红书/主号:测试*", now)).toBe("作品表现明细-小红书-主号-测试--2026-12-15.csv");
  });
});
