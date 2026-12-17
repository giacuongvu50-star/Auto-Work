// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import SwitchArchiveModal, { type SwitchArchiveModalProps } from "./SwitchArchiveModal";

/**
 * 切档案遇未确认草稿弹框(PRD 决策 12:保留 / 删除 / 取消 三选项)。
 * 锁住三个出口各自只触发对应回调,Esc 与点遮罩都等于取消。
 */

function setup(overrides: Partial<SwitchArchiveModalProps> = {}) {
  const props: SwitchArchiveModalProps = {
    draft: { id: "s-1", kind: "product", confirmedAt: null, generatedAt: Date.now(), shortSummary: "给独立开发者的增长副驾" },
    targetProfileName: "B 线小号",
    onKeepAndSwitch: vi.fn(),
    onDiscardAndSwitch: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  render(<SwitchArchiveModal {...props} />);
  return props;
}

describe("SwitchArchiveModal", () => {
  afterEach(() => cleanup());

  it("显示目标档案名、草稿类型和摘要", () => {
    setup();
    expect(screen.getByText(/切到「B 线小号」前先确认一下/)).toBeInTheDocument();
    expect(screen.getByText("A 线 推广策略")).toBeInTheDocument();
    expect(screen.getByText("给独立开发者的增长副驾")).toBeInTheDocument();
  });

  it("B 线草稿显示为定位方案", () => {
    setup({ draft: { id: "s-2", kind: "personal", confirmedAt: null, generatedAt: Date.now(), shortSummary: "" } });
    expect(screen.getByText("B 线 定位方案")).toBeInTheDocument();
  });

  it("三个按钮各自只触发对应回调", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("button", { name: "保留草稿,切换过去" }));
    expect(p.onKeepAndSwitch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "删除草稿,切换过去" }));
    expect(p.onDiscardAndSwitch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "取消切换" }));
    expect(p.onCancel).toHaveBeenCalledTimes(1);
  });

  it("Esc 与点遮罩都等于取消切换,不会删草稿", () => {
    const p = setup();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("dialog"));
    expect(p.onCancel).toHaveBeenCalledTimes(2);
    expect(p.onDiscardAndSwitch).not.toHaveBeenCalled();
    expect(p.onKeepAndSwitch).not.toHaveBeenCalled();
  });

  it("切换未完成时忽略 Escape、遮罩和重复确认，失败后恢复键盘取消", () => {
    const p: SwitchArchiveModalProps = {
      draft: { id: "s-1", kind: "product", shortSummary: "待确认方向", confirmedAt: null, generatedAt: Date.now() },
      targetProfileName: "中文 工作空间 #1",
      onKeepAndSwitch: vi.fn(), onDiscardAndSwitch: vi.fn(), onCancel: vi.fn(),
    };
    const view = render(<SwitchArchiveModal {...p} busy />);
    expect(screen.getByRole("status")).toHaveTextContent("正在切换档案");
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("dialog"));
    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(p.onKeepAndSwitch).not.toHaveBeenCalled();
    expect(p.onDiscardAndSwitch).not.toHaveBeenCalled();
    expect(p.onCancel).not.toHaveBeenCalled();
    view.rerender(<SwitchArchiveModal {...p} error="网络暂时不可用，请重试" />);
    expect(screen.getByRole("alert")).toHaveTextContent("请重试");
    expect(screen.getByRole("button", { name: "保留草稿,切换过去" })).toBeEnabled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(p.onCancel).toHaveBeenCalledOnce();
  });
});
