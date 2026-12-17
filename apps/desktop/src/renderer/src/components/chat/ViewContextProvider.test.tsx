// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useReportSelection, useViewContext, ViewContextProvider } from "./ViewContextProvider";

/**
 * 上下文这东西错了不会报错,只会让合伙人**对着另一个对象动手** —— 所以这里盯的是
 * 「什么时候必须清掉」:切页、离开页面、上报 null。
 */

function Probe() {
  const { context, setPage } = useViewContext();
  return (
    <div>
      <span data-testid="ctx">{JSON.stringify(context)}</span>
      <button onClick={() => setPage("data")}>去数据中心</button>
    </div>
  );
}

function Reporter({ id }: { id: string | null }) {
  useReportSelection(id ? { kind: "content", id, label: `稿子 ${id}` } : null);
  return null;
}

const ctx = () => JSON.parse(screen.getByTestId("ctx").textContent ?? "{}") as { page: string; selection?: { id: string } };

afterEach(cleanup);

describe("ViewContextProvider", () => {
  it("默认只有页面", () => {
    render(<ViewContextProvider initialPage="review"><Probe /></ViewContextProvider>);
    expect(ctx()).toEqual({ page: "review" });
  });

  it("页面上报选中对象后带上它", () => {
    render(
      <ViewContextProvider initialPage="review">
        <Reporter id="c-1" />
        <Probe />
      </ViewContextProvider>,
    );
    expect(ctx().selection?.id).toBe("c-1");
  });

  /** 上一页选中的稿子在新页面没有意义 —— 留着会让「这个」指向用户已经看不见的东西 */
  it("切页清掉选中对象", () => {
    render(
      <ViewContextProvider initialPage="review">
        <Reporter id="c-1" />
        <Probe />
      </ViewContextProvider>,
    );
    expect(ctx().selection?.id).toBe("c-1");
    fireEvent.click(screen.getByRole("button", { name: "去数据中心" }));
    expect(ctx()).toEqual({ page: "data" });
  });

  /** 离开页面后仍以为你盯着那篇稿子,正是「AI 改错了另一篇」的成因 */
  it("上报的组件卸载后自动清掉", () => {
    function Host({ show }: { show: boolean }) {
      return (
        <ViewContextProvider initialPage="review">
          {show && <Reporter id="c-1" />}
          <Probe />
        </ViewContextProvider>
      );
    }
    const { rerender } = render(<Host show />);
    expect(ctx().selection?.id).toBe("c-1");
    rerender(<Host show={false} />);
    expect(ctx().selection).toBeUndefined();
  });

  it("上报 null = 这一页现在没选中东西", () => {
    function Host({ id }: { id: string | null }) {
      return (
        <ViewContextProvider initialPage="review">
          <Reporter id={id} />
          <Probe />
        </ViewContextProvider>
      );
    }
    const { rerender } = render(<Host id="c-1" />);
    expect(ctx().selection?.id).toBe("c-1");
    rerender(<Host id={null} />);
    expect(ctx().selection).toBeUndefined();
  });

  it("Provider 外面用会当场报错", () => {
    expect(() => render(<Probe />)).toThrow("useViewContext 必须在 ViewContextProvider 内使用");
  });
});
