// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ChatDrawer from "./ChatDrawer";
import { ChatProvider } from "./ChatProvider";
import { useReportSelection, ViewContextProvider } from "./ViewContextProvider";
import { WorkbenchStateProvider } from "@/components/workbench/useWorkbenchState";

/**
 * 抽屉本身没什么逻辑(内容全来自 ChatProvider),所以这里只盯三件它**自己**负责的事:
 * 关着不渲染、当前在看什么要显示出来、以及从这里发出去的消息带着上下文。
 *
 * 第三条是最要紧的:抽屉是「就地对话」的入口,它发出去的那句若不带上下文,
 * 整个 docs/43 就白做了 —— 而这件事在界面上看不出来。
 */

let send: ReturnType<typeof vi.fn>;

function mockGravity() {
  send = vi.fn(async () => ({ accepted: true }));
  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: {
      chat: {
        history: vi.fn(async () => ({ sessionId: "s1", messages: [] })),
        listSessions: vi.fn(async () => []),
        send,
        cancel: vi.fn(async () => {}),
        newSession: vi.fn(async () => {}),
        deleteSession: vi.fn(async () => {}),
        switchSession: vi.fn(async () => {}),
        startLine: vi.fn(async () => ({ messages: [] })),
        onEvent: () => () => {},
      },
      workbench: {
        state: vi.fn(async () => ({ line: "product", profile: { id: "p1", kind: "product" }, providerName: "mock" })),
        recomputeStatus: vi.fn(async () => null),
      },
    },
  });
}

function Reporter({ label }: { label: string }) {
  useReportSelection({ kind: "record", id: "r-1", label });
  return null;
}

function mount(open: boolean, withSelection = true) {
  const onClose = vi.fn();
  render(
    <ViewContextProvider initialPage="data">
      <ChatProvider>
        <WorkbenchStateProvider>
          {withSelection && <Reporter label="【小红书】三个坑" />}
          <ChatDrawer open={open} onClose={onClose} onOpenSettings={vi.fn()} />
        </WorkbenchStateProvider>
      </ChatProvider>
    </ViewContextProvider>,
  );
  return { onClose };
}

beforeEach(() => { mockGravity(); });
afterEach(cleanup);

describe("合伙人抽屉", () => {
  it("关着的时候什么都不渲染", () => {
    mount(false);
    expect(screen.queryByTestId("chat-drawer")).toBeNull();
  });

  it("显示当前选中的对象(发出去的那句会带上它,所以必须看得见)", () => {
    mount(true);
    expect(screen.getByTestId("chat-drawer-context").textContent).toContain("三个坑");
  });

  it("没有选中对象时显示页面名,而不是留空让人猜", () => {
    mount(true, false);
    expect(screen.getByTestId("chat-drawer-context").textContent).toContain("数据中心");
  });

  it("收起按钮只回调,不结束会话", () => {
    const { onClose } = mount(true);
    fireEvent.click(screen.getByRole("button", { name: "收起合伙人" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("从抽屉里发的消息带着上下文", async () => {
    mount(true);
    // 输入框是 ARIA 1.2 的 combobox(slash 命令面板要它),不是 textbox
    const box = await screen.findByRole("combobox", { name: "输入消息" });
    // 等工作台状态落地再输入:profileId 一到,ChatPanel 会按档案重读草稿并覆盖输入框 ——
    // 先敲字会被那次覆盖擦掉(排查了一轮才看出来,留个注释省下次)
    await act(async () => { await Promise.resolve(); });
    fireEvent.change(box, { target: { value: "为什么它掉了" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0]).toBe("为什么它掉了");
    expect(send.mock.calls[0][2]).toEqual({
      page: "data",
      selection: { kind: "record", id: "r-1", label: "【小红书】三个坑" },
    });
  });
});
