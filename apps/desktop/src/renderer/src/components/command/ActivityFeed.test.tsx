// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ActivityFeed from "./ActivityFeed";

/**
 * 面板本身只做三件事:把数据合成的流渲染出来、点一条能跳走、以及**把「没有动态」
 * 和「读不出来」分开说**。第三件最要紧 —— 混在一起时,一次 IPC 失败看起来就像
 * 「你什么都没干过」。
 */

const T = (h: number) => new Date(`2026-09-28T${String(h).padStart(2, "0")}:00:00Z`).getTime();
let offPlan: ReturnType<typeof vi.fn>;
let offPublish: ReturnType<typeof vi.fn>;

function mockGravity(over: Record<string, unknown> = {}, fail = false) {
  offPlan = vi.fn();
  offPublish = vi.fn();
  const reject = () => Promise.reject(new Error("服务端不可达"));
  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: {
      plan: {
        get: fail ? reject : vi.fn(async () => over.plan ?? null),
        onEvent: vi.fn(() => offPlan),
      },
      content: { list: vi.fn(async () => over.contents ?? []) },
      publish: {
        overview: vi.fn(async () => over.overview ?? []),
        listJobs: vi.fn(async () => over.jobs ?? []),
        subscribe: vi.fn(() => offPublish),
      },
      accounts: { list: vi.fn(async () => over.accounts ?? []) },
      review: { list: vi.fn(async () => over.reviews ?? []) },
    },
  });
}

const onNavigate = vi.fn();
beforeEach(() => { onNavigate.mockClear(); });
afterEach(cleanup);

describe("最近发生", () => {
  it("有动态时按倒序列出,并显示相对时间", async () => {
    mockGravity({
      contents: [{ id: "c1", taskId: "t1", channel: "xiaohongshu", format: "note", variants: [{ id: "v1" }], usedAssetIds: [], createdAt: Date.now() - 5 * 60_000 }],
      overview: [{ record: { id: "r1", channel: "zhihu", url: "https://zhuanlan.zhihu.com/p/1", publishedAt: Date.now() - 60 * 60_000 }, task: { id: "t2", topic: "怎么选副业" }, latestMetric: null }],
    });
    render(<ActivityFeed onNavigate={onNavigate} />);
    expect(await screen.findByText(/生成了内容/)).toBeTruthy();
    expect(screen.getByText(/发布到知乎/)).toBeTruthy();
    expect(screen.getByText("5 分钟前")).toBeTruthy();
    const rows = screen.getAllByRole("button").filter((b) => b.textContent !== "刷新");
    expect(rows[0].textContent).toContain("生成了内容");
  });

  it("点一条跳到它该去的页面", async () => {
    mockGravity({
      overview: [{ record: { id: "r1", channel: "zhihu", url: "u", publishedAt: T(9) }, task: { id: "t1", topic: "三个坑" }, latestMetric: null }],
    });
    render(<ActivityFeed onNavigate={onNavigate} />);
    fireEvent.click(await screen.findByText(/发布到知乎/));
    expect(onNavigate).toHaveBeenCalledWith("queue");
  });

  /** 空态是引导,不是一句「暂无动态」 */
  it("什么都没有时给下一步,而不是「暂无动态」", async () => {
    mockGravity();
    render(<ActivityFeed onNavigate={onNavigate} />);
    const empty = await screen.findByText(/还没有可记录的动作/);
    expect(empty.textContent).toContain("安排接下来 7 天");
    expect(screen.queryByText(/暂无动态/)).toBeNull();
  });

  /** 读失败必须说出来 —— 否则一次 IPC 失败看起来就是「你什么都没干过」 */
  it("读不出来时报错,不伪装成空", async () => {
    mockGravity({}, true);
    render(<ActivityFeed onNavigate={onNavigate} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("读不出最近动态");
    expect(screen.queryByText(/还没有可记录的动作/)).toBeNull();
  });

  it("卸载时把两个订阅都退掉", async () => {
    mockGravity();
    const { unmount } = render(<ActivityFeed onNavigate={onNavigate} />);
    await screen.findByText(/还没有可记录的动作/);
    unmount();
    await waitFor(() => {
      expect(offPlan).toHaveBeenCalled();
      expect(offPublish).toHaveBeenCalled();
    });
  });
});
