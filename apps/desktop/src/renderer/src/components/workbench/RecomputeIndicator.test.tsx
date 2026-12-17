// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// 评审 #XXX:RecomputeIndicator 直接订阅 useWorkbenchState,测试时用 stub 状态
// 模拟不同场景,避免拉 workbench.state / workbench.recomputeStatus IPC。
let mockState: {
  recomputeStatus:
    | { kind: "strategy" | "plan"; status: "running" }
    | { kind: "strategy" | "plan"; status: "error"; error: string }
    | null;
} = { recomputeStatus: null };
vi.mock("@/components/workbench/useWorkbenchState", () => ({
  useWorkbenchState: () => ({ state: mockState, apply: vi.fn(), refresh: vi.fn() }),
}));

import RecomputeIndicator from "./RecomputeIndicator";

describe("RecomputeIndicator(评审 #XXX — 跨页面重算进度指示器)", () => {
  beforeEach(() => {
    mockState = { recomputeStatus: null };
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("recomputeStatus=null → 不渲染", () => {
    mockState = { recomputeStatus: null };
    const { container } = render(<RecomputeIndicator />);
    expect(container.firstChild).toBeNull();
  });

  it("recomputeStatus=running(strategy) → 显示「正在重新生成策略…」+ LLM 提示", () => {
    mockState = { recomputeStatus: { kind: "strategy", status: "running" } };
    render(<RecomputeIndicator />);
    expect(screen.getByText(/正在重新生成策略/)).toBeInTheDocument();
    // 提示用户可以切到其他页面
    expect(screen.getByText(/可切到其他页面/)).toBeInTheDocument();
  });

  it("recomputeStatus=running(plan) → 显示「正在重新生成计划…」", () => {
    mockState = { recomputeStatus: { kind: "plan", status: "running" } };
    render(<RecomputeIndicator />);
    expect(screen.getByText(/正在重新生成计划/)).toBeInTheDocument();
  });

  it("recomputeStatus=error(strategy) → 显示「策略重算失败」+ error 文案 + 关闭按钮", () => {
    mockState = {
      recomputeStatus: { kind: "strategy", status: "error", error: "deepseek API 限流" },
    };
    render(<RecomputeIndicator />);
    expect(screen.getByText(/策略重算失败/)).toBeInTheDocument();
    expect(screen.getByText("deepseek API 限流")).toBeInTheDocument();
  });

  it("点「关闭」→ error 指示器消失", async () => {
    mockState = {
      recomputeStatus: { kind: "plan", status: "error", error: "请先确认策略" },
    };
    render(<RecomputeIndicator />);
    expect(screen.getByText(/计划重算失败/)).toBeInTheDocument();
    const closeBtn = screen.getByRole("button", { name: /关闭/ });
    fireEvent.click(closeBtn);
    await waitFor(() => expect(screen.queryByText(/计划重算失败/)).toBeNull());
  });

  it("error 状态从「error」变「null」→ 之前 dismissed 标记被清(下次同样 error 不被自动 dismiss)", async () => {
    mockState = {
      recomputeStatus: { kind: "strategy", status: "error", error: "X" },
    };
    const { rerender } = render(<RecomputeIndicator />);
    fireEvent.click(screen.getByRole("button", { name: /关闭/ }));
    // dismissed 现在 = "X",indicator 消失
    await waitFor(() => expect(screen.queryByText(/策略重算失败/)).toBeNull());
    // 状态变 null → useEffect 清掉 dismissed
    mockState = { recomputeStatus: null };
    rerender(<RecomputeIndicator />);
    // 再来一个新的 error
    mockState = {
      recomputeStatus: { kind: "strategy", status: "error", error: "X" },
    };
    rerender(<RecomputeIndicator />);
    // 重新显示(dismissed 被 useEffect 清了)
    expect(screen.getByText(/策略重算失败/)).toBeInTheDocument();
  });
});
