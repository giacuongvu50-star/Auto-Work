// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import DataCenter from "./DataCenter";

vi.mock("@/components/chat/ViewContextProvider", () => ({ useReportSelection: () => {} }));
vi.mock("@/components/data/AccountOverviewPanel", () => ({ default: () => null }));
vi.mock("@/components/data/ExternalWorksImport", () => ({ default: () => null }));
vi.mock("@/components/data/WorkPerformanceDialog", () => ({ default: () => null }));
vi.mock("@/components/charts/WorkTrendCard", () => ({ default: () => null }));
vi.mock("@/components/charts/ChannelBars", () => ({ default: () => null }));
vi.mock("@/components/data/CollectionPanel", () => ({
  default: ({ initialRecordId, onReadComplete }: { initialRecordId?: string; onReadComplete?: () => void }) => <div><span data-testid="collection-selected">{initialRecordId ?? ""}</span>{onReadComplete && <button onClick={onReadComplete}>模拟读取完成</button>}</div>,
}));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("从作品工作区进入数据中心时选中这篇作品、打开采集区，并能返回同一篇", async () => {
  const overview = [{
    record: { id: "rec-a", taskId: "task-a", channel: "xiaohongshu", accountId: "xhs-account", url: "https://example.com/a", profileId: "p", publishedAt: 1 },
    task: { id: "task-a", topic: "这篇作品" },
    latestMetric: null,
  }];
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    publish: { overview: vi.fn().mockResolvedValue(overview) },
    accounts: { list: vi.fn().mockResolvedValue([{ id: "xhs-account", channel: "xiaohongshu", displayName: "小红书账号" }]) },
    comments: { listPendingFollowups: vi.fn().mockResolvedValue([]), listAll: vi.fn().mockResolvedValue([]) },
    metrics: { history: vi.fn().mockResolvedValue([]) },
  } });
  const onOpenTask = vi.fn();
  render(<DataCenter taskRequest={{ taskId: "task-a", nonce: 1 }} onOpenTask={onOpenTask} />);
  await waitFor(() => expect(screen.getByTestId("collection-selected").textContent).toBe("rec-a"));
  expect(screen.getByRole("button", { name: "浏览器采集" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(screen.getByRole("button", { name: "返回这篇作品" }));
  expect(onOpenTask).toHaveBeenCalledWith("task-a");
});

it("读取完成后给出回到作品和看复盘，而不是把用户留在数据中心", async () => {
  const overview = [{
    record: { id: "rec-a", taskId: "task-a", channel: "xiaohongshu", accountId: "xhs-account", url: "https://example.com/a", profileId: "p", publishedAt: 1 },
    task: { id: "task-a", topic: "这篇作品" },
    latestMetric: null,
  }];
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    publish: { overview: vi.fn().mockResolvedValue(overview) },
    accounts: { list: vi.fn().mockResolvedValue([{ id: "xhs-account", channel: "xiaohongshu", displayName: "小红书账号" }]) },
    comments: { listPendingFollowups: vi.fn().mockResolvedValue([]), listAll: vi.fn().mockResolvedValue([]) },
    metrics: { history: vi.fn().mockResolvedValue([]) },
  } });
  const onOpenTask = vi.fn();
  render(<DataCenter taskRequest={{ taskId: "task-a", nonce: 2 }} onOpenTask={onOpenTask} />);
  await waitFor(() => expect(screen.getByTestId("collection-selected").textContent).toContain("rec-a"));
  fireEvent.click(screen.getByRole("button", { name: "模拟读取完成" }));
  expect(await screen.findByText("这篇作品的数据已更新")).toBeTruthy();
  expect(screen.getByRole("button", { name: "看这篇复盘" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "回到这篇作品" }));
  expect(onOpenTask).toHaveBeenCalledWith("task-a");
});
