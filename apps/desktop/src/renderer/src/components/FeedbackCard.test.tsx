// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import FeedbackCard, { buildFeedbackMailto, formatFeedbackReport } from "./FeedbackCard";

const writeTextMock = vi.fn(async (_text: string) => {});

beforeEach(() => {
  writeTextMock.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: writeTextMock },
  });
  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: {
      app: { info: async () => ({ version: "0.2.1", platform: "win32" }) },
      auth: { session: async () => ({ email: null }) },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("将用户选择的问题类型写入主题与正文，并去除内部开发黑话", () => {
  const report = formatFeedbackReport(
    { version: "0.2.1", platform: "win32", userEmail: "user@example.com" },
    "feature",
    "希望素材库支持批量导出",
  );
  expect(report.subject).toContain("[功能建议]");
  expect(report.body).toContain("类型：功能建议");
  expect(report.body).toContain("Gravity v0.2.1 (win32)");
  expect(report.body).not.toMatch(/owner|Sentry|mock/i);

  const mailto = buildFeedbackMailto(
    { version: "0.2.1", platform: "win32", userEmail: null },
    "data",
    "数据未同步",
  );
  expect(decodeURIComponent(mailto)).toContain("[数据异常]");
});

it("支持一键复制完整反馈与脱敏环境信息（无需配置本地邮箱客户端）", async () => {
  render(<FeedbackCard />);
  expect(screen.queryByText(/owner|Sentry/i)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "写反馈" }));
  await screen.findByText(/Gravity v0\.2\.1/);

  fireEvent.click(screen.getByRole("button", { name: "功能建议" }));
  fireEvent.change(screen.getByLabelText("详细描述（必填）"), {
    target: { value: "希望增加一键批量导出" },
  });
  fireEvent.click(screen.getByRole("button", { name: "一键复制反馈" }));

  await waitFor(() => expect(writeTextMock).toHaveBeenCalledTimes(1));
  const copiedText = String(writeTextMock.mock.calls[0]?.[0] ?? "");
  expect(copiedText).toContain("[功能建议]");
  expect(copiedText).toContain("希望增加一键批量导出");
  expect(copiedText).toContain("Gravity v0.2.1 (win32)");
  expect(await screen.findByText("已复制诊断内容")).toBeInTheDocument();
});
