// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PlanTask, PublishOverviewItem } from "@gravity/core";
import TodayOverviewCard, { summarizeRecentPerformance } from "./TodayOverviewCard";

afterEach(cleanup);

describe("TodayOverviewCard", () => {
  it("summarizes views, interactions, and top work accurately", () => {
    const summary = summarizeRecentPerformance([
      {
        record: { id: "r1", taskId: "t1", channel: "xiaohongshu", url: "https://xhs.test/1", publishedAt: 100 },
        task: { id: "t1", planId: "p", date: "2026-12-15", channel: "xiaohongshu", format: "note", topic: "作品A", goal: "", status: "published" },
        latestMetric: { id: "m1", publishRecordId: "r1", capturedAt: 200, views: 1200, likes: 80, comments: 12, shares: 5 } as PublishOverviewItem["latestMetric"],
      } as PublishOverviewItem,
      {
        record: { id: "r2", taskId: "t2", channel: "douyin", url: "https://dy.test/2", publishedAt: 120 },
        task: { id: "t2", planId: "p", date: "2026-12-16", channel: "douyin", format: "video_script", topic: "作品B", goal: "", status: "published" },
        latestMetric: { id: "m2", publishRecordId: "r2", capturedAt: 220, views: 3500, likes: 210, comments: 30, shares: 20 } as PublishOverviewItem["latestMetric"],
      } as PublishOverviewItem,
    ]);
    expect(summary.publishedCount).toBe(2);
    expect(summary.totalViews).toBe(4700);
    expect(summary.totalInteractions).toBe(357);
    expect(summary.topWork).toEqual({ title: "作品B", views: 3500 });
  });

  it("renders live task progress, recent metrics, and quick navigation actions", async () => {
    const onNavigate = vi.fn();
    Object.defineProperty(window, "gravity", {
      configurable: true,
      value: {
        publish: { overview: vi.fn().mockResolvedValue([]) },
        accounts: { list: vi.fn().mockResolvedValue([]) },
      },
    });
    const tasks: PlanTask[] = [
      { id: "t1", planId: "p", date: "2026-12-15", channel: "xiaohongshu", format: "note", topic: "A", goal: "", status: "review" },
      { id: "t2", planId: "p", date: "2026-12-16", channel: "douyin", format: "video_script", topic: "B", goal: "", status: "published" },
    ];
    render(<TodayOverviewCard profileId="p1" tasks={tasks} onNavigate={onNavigate} />);
    fireEvent.click(await screen.findByRole("button", { name: /去审 1 篇/ }));
    expect(onNavigate).toHaveBeenCalledWith("review");
    fireEvent.click(screen.getByRole("button", { name: /进入创作画布/ }));
    expect(onNavigate).toHaveBeenCalledWith("canvas");
  });
});
