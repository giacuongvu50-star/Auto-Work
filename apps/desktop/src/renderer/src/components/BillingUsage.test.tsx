// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import BillingUsage from "./BillingUsage";
afterEach(cleanup);
const props = {
  quota: { llm_flash_tokens: 1000, llm_pro_tokens: 200 },
  usage: [], loading: false, error: null, localError: null,
  local: { month: "2026-10", byokImages: 54, localImages: 13, videos: 0, byokTextCalls: 0 },
};
it("零平台记录仍显示两项完整额度及本机历史图片记录", () => {
  render(<BillingUsage {...props} />);
  expect(screen.getAllByText("已用 0% · 剩余 100%")).toHaveLength(2);
  expect(screen.getByText("54 次")).toBeInTheDocument();
  expect(screen.getByText("13 次")).toBeInTheDocument();
  expect(screen.getByText(/整台设备/)).toBeInTheDocument();
});
it("平台失败不伪装成零用量，本机记录仍能显示", () => {
  render(<BillingUsage {...props} error="网络中断" />);
  expect(screen.getByRole("alert")).toHaveTextContent("平台用量加载失败");
  expect(screen.queryByText(/剩余 100%/)).not.toBeInTheDocument();
  expect(screen.getByText("54 次")).toBeInTheDocument();
  expect(screen.getAllByText("套餐包含此项额度")).toHaveLength(2);
});
it("加载中不显示零用量；未知配额不等于零配额", () => {
  const view = render(<BillingUsage {...props} loading />);
  expect(screen.queryByText(/剩余 100%/)).not.toBeInTheDocument();
  expect(screen.getAllByText("正在读取…")).toHaveLength(2);
  view.rerender(<BillingUsage {...props} quota={{ llm_flash_tokens: 0 }} />);
  expect(screen.getByText("当前套餐不含该项额度")).toBeInTheDocument();
  expect(screen.getByText("配额暂不可用")).toBeInTheDocument();
});
it("真实用量计算百分比，本机读取失败不隐藏平台结果", () => {
  render(<BillingUsage {...props} usage={[{ kind: "llm_flash", totalTokens: 250, calls: 3 }]} local={null} localError="失败" />);
  expect(screen.getByText("已用 25% · 剩余 75%")).toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "本机生成记录" })).getByRole("alert")).toBeInTheDocument();
});
