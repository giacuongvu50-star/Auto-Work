// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import HighlightedIssueBanner from "./HighlightedIssueBanner";
import type { DiagnosisIssue } from "@gravity/core";

const baseIssue: DiagnosisIssue = {
  area: "pricing",
  severity: "high",
  detail: "定价偏高,与目标用户付费意愿不符",
  suggestion: "考虑分层定价 + 早期用户折扣",
};

afterEach(cleanup);

describe("诊断跳转 banner", () => {
  it("显示来源标签 + area 中文 + 严重度 + 详情 + 建议", () => {
    render(<HighlightedIssueBanner issue={baseIssue} onClose={() => {}} />);
    expect(screen.getByText("来自产品诊断")).toBeTruthy();
    expect(screen.getByText(/定价 · 高优先级/)).toBeTruthy();
    expect(screen.getByText(baseIssue.detail)).toBeTruthy();
    expect(screen.getByText(`建议:${baseIssue.suggestion}`)).toBeTruthy();
  });
  it("中等 / 低严重度显示对应文案", () => {
    render(<HighlightedIssueBanner issue={{ ...baseIssue, severity: "medium" }} onClose={() => {}} />);
    expect(screen.getByText(/定价 · 中优先级/)).toBeTruthy();
  });
  it("关闭按钮触发 onClose 回调", () => {
    const onClose = vi.fn();
    render(<HighlightedIssueBanner issue={baseIssue} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("建议为空时只渲染 detail,不渲染「建议:」前缀", () => {
    render(
      <HighlightedIssueBanner
        issue={{ ...baseIssue, suggestion: "" }}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByText(/^建议:/)).toBeNull();
  });
  it("未知 area 回落显示原始字符串,不被吞", () => {
    render(
      <HighlightedIssueBanner
        // 模拟 core 包加了新 area、UI 还没跟进时 —— 标签表查不到,应显示原值
        issue={{ ...baseIssue, area: "渠道配比" as DiagnosisIssue["area"] }}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText(/渠道配比 · 高优先级/)).toBeTruthy();
  });
});
