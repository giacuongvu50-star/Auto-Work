import { describe, expect, it } from "vitest";
import { JOB_STATUS_MAP, jobStatusView } from "./publishJobStatus";

/**
 * 状态映射门禁
 *
 * 起因:`waiting_user_action` 加进 PublishJobStatusName 时这张表没跟上,
 * 直接把 #180 的 CI typecheck 打挂。类型层面 Record<PublishJobStatusName, …>
 * 能拦漏键,这里再从值这一侧兜一道 —— 顺便挡住「加了键但标签留空 / 忘了翻译」。
 */
describe("JOB_STATUS_MAP", () => {
  it("每个状态都有非空中文标签(不能是英文键名直接顶上)", () => {
    for (const [status, view] of Object.entries(JOB_STATUS_MAP)) {
      expect(view.label.length, `${status} 缺标签`).toBeGreaterThan(0);
      expect(view.label, `${status} 的标签还是英文键名`).not.toBe(status);
      // UI 文案用中文(CLAUDE.md 硬约束)
      expect(view.label, `${status} 的标签不含中文`).toMatch(/[一-龥]/);
    }
  });

  it("终态用得上区分度:已发布是 success,已放弃是 destructive", () => {
    expect(JOB_STATUS_MAP.published.variant).toBe("success");
    expect(JOB_STATUS_MAP.failed_abandoned.variant).toBe("destructive");
  });

  it("waiting_user_action 必须在表里 —— 就是它漏了才打挂 CI", () => {
    expect(JOB_STATUS_MAP.waiting_user_action).toBeDefined();
  });

  it("未知状态兜底:显示原始值而不是空白", () => {
    const v = jobStatusView("some_future_status");
    expect(v.label).toBe("some_future_status");
    expect(v.variant).toBe("secondary");
  });
});
