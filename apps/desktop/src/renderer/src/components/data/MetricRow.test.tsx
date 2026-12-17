// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import MetricRow, { type OverviewItem } from "./MetricRow";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("确认后删除发布记录并通知父列表移除该行", async () => {
  const remove = vi.fn().mockResolvedValue({ ok: true });
  (window as unknown as { gravity: unknown }).gravity = { publish: { remove } };
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const onDeleted = vi.fn();
  const item: OverviewItem = {
    record: { id: "record-1", taskId: "task-1", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/abc", publishedAt: Date.now() },
    task: null,
    latestMetric: null,
  };
  render(<MetricRow item={item} onSaved={vi.fn()} onDeleted={onDeleted} />);

  fireEvent.click(screen.getByRole("button", { name: "删除" }));

  await waitFor(() => expect(remove).toHaveBeenCalledWith("record-1"));
  expect(onDeleted).toHaveBeenCalledWith("record-1");
});

/** 已删除的作品必须标出来 —— 记录与历史指标是有意保留的,但这里和有效作品长得
 *  一样时,用户会对着一篇已经没了的作品回填数据,读取失败还不知道为什么。 */
function makeItem(overrides: Partial<OverviewItem["record"]> = {}): OverviewItem {
  return {
    record: {
      id: "record-1",
      taskId: "task-1",
      channel: "xiaohongshu",
      url: "https://www.xiaohongshu.com/explore/abc",
      publishedAt: Date.now(),
      ...overrides,
    },
    // task 传 null:行里会走「(任务已删除)」兜底文案 —— 它不等于「已删除」,
    // 精确匹配不会把下面的断言带跑(vitest 的 queryByText 是全串匹配)
    task: null,
    latestMetric: null,
  };
}

it("作品已确认删除 → 行上带「已删除」", () => {
  (window as unknown as { gravity: unknown }).gravity = { publish: { remove: vi.fn() } };
  render(<MetricRow item={makeItem({ deletedAt: Date.now() })} onSaved={vi.fn()} onDeleted={vi.fn()} />);

  expect(screen.getByText("已删除")).toBeInTheDocument();
});

it("没删除的作品不带这个标记(否则标记就没有信息量)", () => {
  (window as unknown as { gravity: unknown }).gravity = { publish: { remove: vi.fn() } };
  render(<MetricRow item={makeItem()} onSaved={vi.fn()} onDeleted={vi.fn()} />);

  expect(screen.queryByText("已删除")).not.toBeInTheDocument();
});
