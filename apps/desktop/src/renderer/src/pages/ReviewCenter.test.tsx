// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ReviewCenter from "./ReviewCenter";
vi.mock("@/components/chat/ViewContextProvider", () => ({ useReportSelection: () => {} }));
afterEach(cleanup);

function mockReview(taskOverrides: Record<string, unknown> = {}, contentOverrides: Record<string, unknown> = {}) {
  const update = vi.fn();
  const updateTaskStatus = vi.fn();
  const content = {
    id: "c", revision: "r1", channel: "xiaohongshu", format: "note", createdAt: 0, usedAssetIds: [],
    variants: [{ id: "v", title: "标题", body: "正文", hashtags: [] }],
    ...contentOverrides,
  };
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    plan: {
      get: vi.fn().mockResolvedValue({ plan: { id: "p" }, tasks: [{ id: "t", contentId: "c", channel: "xiaohongshu", status: "review", topic: "主题", date: "2026-11-06", goal: "目标", planId: "p", ...taskOverrides }] }),
      onEvent: () => () => {},
      updateTaskStatus,
    },
    content: { list: vi.fn().mockResolvedValue([content]), update },
  } });
  return { update, updateTaskStatus };
}

it("审核中心只做聚合：打开作品工作区，不在本页修改或发布", async () => {
  const { update, updateTaskStatus } = mockReview();
  const onOpenTask = vi.fn();
  render(<ReviewCenter onNavigate={vi.fn()} onOpenTask={onOpenTask} />);
  fireEvent.click(await screen.findByRole("button", { name: /打开这篇作品，核对并发布/ }));
  expect(onOpenTask).toHaveBeenCalledWith("t");
  expect(update).not.toHaveBeenCalled();
  expect(updateTaskStatus).not.toHaveBeenCalled();
});

it("没有待审内容时指向发布日历继续制作", async () => {
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    plan: { get: vi.fn().mockResolvedValue({ plan: { id: "p" }, tasks: [] }), onEvent: () => () => {} },
    content: { list: vi.fn().mockResolvedValue([]) },
  } });
  const onNavigate = vi.fn();
  render(<ReviewCenter onNavigate={onNavigate} />);
  expect(await screen.findByText(/当前没有待审内容/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "查看发布日历" }));
  expect(onNavigate).toHaveBeenCalledWith("calendar");
});

it("读取失败给出重试，不伪装成空列表", async () => {
  const get = vi.fn().mockRejectedValueOnce(new Error("连接中断")).mockResolvedValue(null);
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    plan: { get, onEvent: () => () => {} },
    content: { list: vi.fn().mockResolvedValue([]) },
  } });
  render(<ReviewCenter onNavigate={vi.fn()} />);
  expect(await screen.findByText("连接中断")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(screen.queryByText("连接中断")).toBeNull());
  expect(get).toHaveBeenCalledTimes(2);
});

it("支持多图套图切换预览与一键打包导出套图与文案", async () => {
  const exportBundle = vi.fn().mockResolvedValue({
    canceled: false,
    folderPath: "/tmp/export_01",
    exportedMediaCount: 2,
    hasCopyFile: true,
  });
  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: {
      plan: {
        get: vi.fn().mockResolvedValue({
          plan: { id: "p" },
          tasks: [{ id: "t1", contentId: "c1", channel: "xiaohongshu", status: "review", topic: "生活助理", date: "2026-12-16", goal: "种草", planId: "p" }],
        }),
        onEvent: () => () => {},
      },
      assets: {
        list: vi.fn().mockResolvedValue([
          { id: "a1", type: "image", title: "玄关封面", filePath: "/tmp/a1.jpg", tags: [] },
          { id: "a2", type: "image", title: "桌面清单", filePath: "/tmp/a2.jpg", tags: [] },
        ]),
      },
      content: {
        list: vi.fn().mockResolvedValue([
          {
            id: "c1",
            revision: "r1",
            channel: "xiaohongshu",
            format: "note",
            createdAt: 0,
            usedAssetIds: ["a1", "a2"],
            variants: [{ id: "v1", title: "套图标题", body: "正文内容", hashtags: ["生活助理"], coverAssetId: "a1" }],
          },
        ]),
        exportBundle,
      },
    },
  });

  render(<ReviewCenter onNavigate={vi.fn()} />);
  expect(await screen.findByText("1 / 2 · 封面")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: /图2/ }));
  expect(screen.getByText("2 / 2")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: /导出套图与文案 \(2 张\)/ }));
  await waitFor(() => expect(exportBundle).toHaveBeenCalledTimes(1));
  expect(exportBundle.mock.calls[0][0].mediaItems).toHaveLength(2);
  expect(exportBundle.mock.calls[0][0].copyText).toContain("#生活助理");
});

it("自由画布确认审核通过会调用持久化落库接口", async () => {
  const approveCanvas = vi.fn().mockResolvedValue({ ok: true, taskId: "task_approved_1" });
  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: {
      plan: { get: vi.fn().mockResolvedValue({ plan: { id: "p" }, tasks: [] }), onEvent: () => () => {} },
      creations: { list: vi.fn().mockResolvedValue([]) },
      assets: { list: vi.fn().mockResolvedValue([]) },
      content: {
        list: vi.fn().mockResolvedValue([
          {
            id: "c_canvas",
            taskId: "canvas:cv_1",
            revision: "r1",
            channel: "xiaohongshu",
            format: "note",
            createdAt: 0,
            usedAssetIds: [],
            variants: [{ id: "v1", title: "画布作品", body: "正文", hashtags: [] }],
          },
        ]),
        approveCanvas,
      },
    },
  });

  render(<ReviewCenter onNavigate={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: /确认审核通过/ }));
  await waitFor(() => expect(approveCanvas).toHaveBeenCalledWith("c_canvas"));
});

it("支持在审核中心粘贴已发布链接一键手动入账并跳转数据中心", async () => {
  const record = vi.fn().mockResolvedValue([]);
  const onNavigate = vi.fn();
  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: {
      plan: {
        get: vi.fn().mockResolvedValue({
          plan: { id: "p" },
          tasks: [{ id: "t_manual", contentId: "c_manual", channel: "douyin", status: "review", topic: "抖音图文", date: "2026-12-16", goal: "种草", planId: "p" }],
        }),
        onEvent: () => () => {},
      },
      creations: { list: vi.fn().mockResolvedValue([]) },
      assets: { list: vi.fn().mockResolvedValue([]) },
      content: {
        list: vi.fn().mockResolvedValue([
          {
            id: "c_manual",
            revision: "r1",
            channel: "douyin",
            format: "note",
            createdAt: 0,
            usedAssetIds: [],
            variants: [{ id: "v_manual", title: "抖音图文标题", body: "正文", hashtags: [] }],
          },
        ]),
      },
      publish: { record },
    },
  });

  render(<ReviewCenter onNavigate={onNavigate} />);
  fireEvent.click(await screen.findByRole("button", { name: /已手动发布？贴链接入账/ }));
  fireEvent.change(screen.getByLabelText("已发布作品链接"), {
    target: { value: "https://www.douyin.com/note/123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: /确认入账并标记已发布/ }));
  await waitFor(() =>
    expect(record).toHaveBeenCalledWith({
      taskId: "t_manual",
      url: "https://www.douyin.com/note/123456",
      variantId: "v_manual",
    })
  );
  fireEvent.click(await screen.findByRole("button", { name: /去数据中心查看/ }));
  expect(onNavigate).toHaveBeenCalledWith("data");
});
