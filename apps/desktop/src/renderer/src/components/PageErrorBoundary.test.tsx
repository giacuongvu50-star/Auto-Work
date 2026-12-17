// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PageErrorBoundary } from "./PageErrorBoundary";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Boom({ explode }: { explode: boolean }) {
  if (explode) throw new Error("模拟画布节点渲染异常");
  return <div>正常渲染内容</div>;
}

it("捕获子组件渲染异常，支持重试恢复与 resetKey 自动复位", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const onGoHome = vi.fn();

  const { rerender } = render(
    <PageErrorBoundary resetKey="page-a" scopeLabel="创作画布" onGoHome={onGoHome} homeLabel="返回画布列表">
      <Boom explode />
    </PageErrorBoundary>,
  );

  expect(screen.getByRole("alert")).toBeInTheDocument();
  expect(screen.getByText("创作画布暂时遇到异常")).toBeInTheDocument();
  expect(screen.getByText("模拟画布节点渲染异常")).toBeInTheDocument();

  // 切换 resetKey 后自动恢复正常渲染
  rerender(
    <PageErrorBoundary resetKey="page-b" scopeLabel="创作画布" onGoHome={onGoHome} homeLabel="返回画布列表">
      <Boom explode={false} />
    </PageErrorBoundary>,
  );
  expect(screen.getByText("正常渲染内容")).toBeInTheDocument();

  // 再次报错后点返回按钮触发回调
  rerender(
    <PageErrorBoundary resetKey="page-c" scopeLabel="创作画布" onGoHome={onGoHome} homeLabel="返回画布列表">
      <Boom explode />
    </PageErrorBoundary>,
  );
  fireEvent.click(screen.getByRole("button", { name: "返回画布列表" }));
  expect(onGoHome).toHaveBeenCalledTimes(1);
});
