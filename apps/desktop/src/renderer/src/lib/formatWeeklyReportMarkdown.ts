import type { ReviewDecision, WeeklyReview } from "@gravity/core";

const ACTION_LABELS: Record<ReviewDecision["action"], string> = {
  keep: "保持",
  stop: "停止",
  increase: "加大",
};

/**
 * 生成跨平台（macOS / Windows）安全的周报默认文件名。
 */
export function buildWeeklyReportFilename(weekStart: string): string {
  const safeWeek = (weekStart || "")
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "-")
    .replace(/\.+$/g, "")
    .slice(0, 32);
  return safeWeek ? `每周创作复盘-${safeWeek}.md` : "每周创作复盘.md";
}

/**
 * 将 WeeklyReview 导出为结构清晰的 Markdown，可直接粘贴至飞书、Notion、微信或团队周会文档。
 */
export function formatWeeklyReportMarkdown(review: WeeklyReview): string {
  const lines: string[] = [];
  const weekLabel = review.weekStart ? `${review.weekStart} 起` : "本周";
  lines.push(`# 每周创作复盘（${weekLabel}）`);
  lines.push("");
  const createdAtText = Number.isFinite(review.createdAt)
    ? new Date(review.createdAt).toLocaleString("zh-CN")
    : "";
  if (createdAtText) {
    lines.push(`> 生成时间：${createdAtText}`);
    lines.push("");
  }

  if (review.nextWeekFocus?.trim()) {
    lines.push("## 这一周带走的方向");
    lines.push("");
    lines.push(`> ${review.nextWeekFocus.trim()}`);
    lines.push("");
  }

  if (review.summary?.trim()) {
    lines.push("## 本周概览");
    lines.push("");
    lines.push(review.summary.trim());
    lines.push("");
  }

  const findings = (Array.isArray(review.findings) ? review.findings : [])
    .filter((f): f is string => typeof f === "string" && f.trim().length > 0);
  if (findings.length > 0) {
    lines.push("## 值得继续的内容");
    lines.push("");
    findings.forEach((finding, index) => {
      lines.push(`${index + 1}. ${finding.trim()}`);
    });
    lines.push("");
  }

  const decisions = (Array.isArray(review.decisions) ? review.decisions : []).filter(
    (d): d is ReviewDecision =>
      Boolean(d) && typeof d.target === "string" && typeof d.reason === "string" && d.target.trim().length > 0,
  );
  if (decisions.length > 0) {
    lines.push("## 下一周行动");
    lines.push("");
    decisions.forEach((decision, index) => {
      const actionLabel = ACTION_LABELS[decision.action] ?? "调整";
      const priorityTag = decision.priority ? ` [P${decision.priority}]` : "";
      lines.push(`### ${index + 1}. ${actionLabel} · ${decision.target.trim()}${priorityTag}`);
      lines.push("");
      lines.push(decision.reason.trim());
      const meta: string[] = [];
      if (decision.timing?.trim()) meta.push(`- **执行时间**：${decision.timing.trim()}`);
      if (decision.successCriterion?.trim()) meta.push(`- **完成标准**：${decision.successCriterion.trim()}`);
      if (meta.length > 0) {
        lines.push("");
        lines.push(...meta);
      }
      lines.push("");
    });
  }

  return `${lines.join("\n").trim()}\n`;
}
