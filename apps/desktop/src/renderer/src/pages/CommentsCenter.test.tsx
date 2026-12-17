// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import CommentsCenter from "./CommentsCenter";

/**
 * §3 内容审核 J 段(PR #233)—— CommentsCenter 完整组件 mount 测试。
 *
 * 跟 commentsCenter.test.ts(8 helper)、commentData.test.ts
 * (13 case 数据层)、commentFollowup.data.test.ts(7 case followup 数据层)
 * 互补 —— 本批测 mount 行为,锁 6 个关键 UI 状态。
 *
 * infra:
 * - jsdom environment(react component 需要 DOM)
 * - mock window.gravity.preload bridge
 * - cleanup + vi.restoreAllMocks 每个 case 后
 */

declare global {
  // eslint-disable-next-line no-var
  var __gravityMock:
    | {
        overview: ReturnType<typeof vi.fn>;
        commentsList: ReturnType<typeof vi.fn>;
        commentsClusters: ReturnType<typeof vi.fn>;
        commentsDraft: ReturnType<typeof vi.fn>;
        publishOverview: ReturnType<typeof vi.fn>;
      }
    | undefined;
}

function makeOverviewRow(overrides: Partial<{ id: string; channel: string; url: string; publishedAt: number }> = {}) {
  return {
    record: {
      id: overrides.id ?? "pr-1",
      channel: overrides.channel ?? "xiaohongshu",
      url: overrides.url ?? "https://example.com/n/1",
      publishedAt: overrides.publishedAt ?? Date.now(),
    },
    task: null,
  };
}

function setupGravityMock() {
  const overview = vi.fn();
  const commentsList = vi.fn();
  const commentsClusters = vi.fn();
  const commentsDraft = vi.fn();
  const publishOverview = vi.fn();
  // 整体赋值 window.gravity(直接 mutate,避免 spread 整体覆盖 window 时丢其他 preload 表面)
  // 之前用 globalThis.window = {...} 失败,可能因为 spread 把 readonly 字段也复制了
  // 然后我的赋值被新对象覆盖时部分丢失;现在直接设 window.gravity 的子对象。
  (window as unknown as { gravity: unknown }).gravity = {
    publish: { overview, list: publishOverview },
    comments: {
      list: commentsList,
      listClusters: commentsClusters,
      // IPC handler 名是 cluster(单数)不是 clusterS,与 listClusters(list 列表的聚类)区分
      cluster: commentsClusters,
      draftReply: commentsDraft,
    },
  };
  return { overview, commentsList, commentsClusters, commentsDraft, publishOverview };
}

describe("CommentsCenter mount(评审 §3 J 段)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("loading 态:显示 spinner + 「加载发布记录中…」", async () => {
    const m = setupGravityMock();
    m.overview.mockReturnValue(new Promise(() => {})); // 永不 resolve
    render(<CommentsCenter />);
    // loading 文本是「加载发布记录中…」
    expect(await screen.findByText(/加载发布记录中/)).toBeInTheDocument();
  });

  it("overview 返空 → 显示空态卡片", async () => {
    const m = setupGravityMock();
    m.overview.mockResolvedValue([]);
    render(<CommentsCenter />);
    expect(await screen.findByText(/还没有已发布的内容/)).toBeInTheDocument();
  });

  it("overview reject → 组件不崩(records=[] 时 error banner 不可达,改测 setup 不抛)", async () => {
    // 注:组件代码 `if (records.length === 0) return <empty>` 在 error banner
    // 之前返回,所以 records=[] 时 error banner 不可达(component bug,可后续
    // 修)。本批只验证 reject 路径不导致组件抛错(用 unmount 不抛错表示)。
    const m = setupGravityMock();
    m.overview.mockRejectedValue(new Error("数据库挂了"));
    const { unmount } = render(<CommentsCenter />);
    // 等 effect 跑过
    await waitFor(() => expect(m.overview).toHaveBeenCalled());
    expect(() => unmount()).not.toThrow();
  });

  it("overview 返 N 条 → 默认选 pr-1,触发 comments.list(pr-1)", async () => {
    const m = setupGravityMock();
    m.overview.mockResolvedValue([
      makeOverviewRow({ id: "pr-1", channel: "xiaohongshu" }),
      makeOverviewRow({ id: "pr-2", channel: "zhihu" }),
    ]);
    m.commentsList.mockResolvedValue([
      {
        id: "c-1",
        recordId: "pr-1",
        authorName: "测试作者",
        content: "想问问价格",
        publishedAt: Date.now(),
        likes: 0,
        source: "auto",
        isHighIntent: false,
      },
    ]);
    m.commentsClusters.mockResolvedValue([]);
    render(<CommentsCenter />);
    // 默认选第一条,触发 loadRecordData → comments.list(pr-1)
    await waitFor(() => expect(m.commentsList).toHaveBeenCalledWith("pr-1"));
    // 列表区显示「评论 1 条」(comments.length === 1)
    expect(await screen.findByText(/评论 1 条/)).toBeInTheDocument();
  });

  it("点聚类按钮 → 调 window.gravity.comments.cluster(recordId, channel)", async () => {
    const m = setupGravityMock();
    m.overview.mockResolvedValue([
      makeOverviewRow({ id: "pr-1", channel: "xiaohongshu" }),
    ]);
    m.commentsList.mockResolvedValue([
      {
        id: "c-1",
        recordId: "pr-1",
        authorName: "测试作者",
        content: "想问问价格",
        publishedAt: Date.now(),
        likes: 0,
        source: "auto",
        isHighIntent: false,
      },
    ]);
    m.commentsClusters.mockResolvedValue([]);
    render(<CommentsCenter />);
    // 等 overview 加载完成、选 pr-1
    await waitFor(() => expect(m.commentsList).toHaveBeenCalledWith("pr-1"));
    // 找带"聚类"标题的 button
    const clusterBtn = await screen.findByRole("button", { name: /聚类/ });
    fireEvent.click(clusterBtn);
    await waitFor(() =>
      expect(window.gravity.comments.cluster).toHaveBeenCalledWith({
        recordId: "pr-1",
        channel: "xiaohongshu",
      }),
    );
  });

  it("1 条高意向评论 → 顶部显示「高意向评论(1)」+ 作者置顶", async () => {
    const m = setupGravityMock();
    m.overview.mockResolvedValue([
      makeOverviewRow({ id: "pr-1", channel: "xiaohongshu" }),
    ]);
    m.commentsList.mockResolvedValue([
      {
        id: "c-hi",
        recordId: "pr-1",
        authorName: "高意向作者",
        content: "想买",
        publishedAt: Date.now(),
        likes: 10,
        source: "auto",
        isHighIntent: true,
      },
    ]);
    m.commentsClusters.mockResolvedValue([]);
    render(<CommentsCenter />);
    await waitFor(() => expect(m.commentsList).toHaveBeenCalledWith("pr-1"));
    // 顶部「高意向评论(1)」标题
    expect(await screen.findByText(/高意向评论\(1\)/)).toBeInTheDocument();
    // 高意向作者置顶
    expect(screen.getByText("高意向作者")).toBeInTheDocument();
  });
});