// 引力场 Gravity · 自动发布事件协议(评审 #177)
//
// 与 chat:event / plan:event 平级,只走 publish:event 单通道 union 类型;
// 渲染层通过 window.gravity.publish.subscribe(handler) 拿到 typed payload,
// 与更新(评审 #175 PR #176 同样的 ChatEvent / 子集 union 模式)。

import type { PublishJob, PublishJobStatusName } from "@gravity/core";
import { emitToRenderer } from "../../events";

/**
 * 自动发布事件 union:
 * - job-queued    入队即发(渲染层立即看到新行)
 * - job-started   publisher 调度器开始执行(状态从 queued → uploading)
 * - job-progress  执行中带进度消息(状态变化 + 错误摘要)
 * - job-success   成功(包含 noteUrl,可点开)
 * - job-failed    失败(包含 error 摘要 + 是否会重试)
 * - health-degraded 24h/72h 健康监测发现异常下跌
 * - consent-needed 账号需重新扫码 / 短信验证
 */
export type PublishEvent =
  | { type: "job-queued"; job: PublishJob }
  | { type: "job-started"; jobId: string }
  | {
      type: "job-progress";
      jobId: string;
      status: PublishJobStatusName;
      message?: string;
    }
  | { type: "job-success"; jobId: string; noteUrl: string }
  | { type: "job-failed"; jobId: string; error: string; willRetry: boolean }
  | { type: "health-degraded"; accountId: string; dropPct: number; noteUrl?: string }
  | { type: "consent-needed"; accountId: string; message: string }
  /** 定时核实已发布作品后的结果；suspected 只在连续两次缺失后为 true，界面负责提示用户确认。 */
  | { type: "record-verification"; recordId: string; taskId: string; suspected: boolean };

/** 主进程 → 渲染层推送(单订阅者拿 typed payload) */
export function emitPublish(event: PublishEvent): void {
  emitToRenderer("publish:event", event);
}