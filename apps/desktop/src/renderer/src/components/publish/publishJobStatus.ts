import type { PublishJobStatusName } from "@gravity/core";

export type BadgeVariant = "default" | "secondary" | "outline" | "success" | "warning" | "destructive";

/**
 * PublishJobStatusName(后端状态机)→ 渲染层中文标签 + Badge variant。
 *
 * 单独拎成 .ts(而不是留在 JobStatusBadge.tsx 里)是为了能被单测直接 import:
 * `waiting_user_action` 加进状态机时这张表没跟上,直接把 #180 的 CI typecheck 打挂了。
 * Record<PublishJobStatusName, …> 本身能拦漏键,但只在编译期、且只有类型对得上时才拦;
 * 配套的 publishJobStatus.test.ts 再从值这一侧兜一道。
 */
export const JOB_STATUS_MAP: Record<PublishJobStatusName, { variant: BadgeVariant; label: string }> = {
  queued: { variant: "secondary", label: "待发布" },
  uploading: { variant: "outline", label: "上传中" },
  platform_reviewing: { variant: "warning", label: "平台审核中" },
  published: { variant: "success", label: "已发布" },
  failed_retry: { variant: "warning", label: "失败重试" },
  failed_abandoned: { variant: "destructive", label: "已放弃" },
  // 评审 #177 blocker-④:不参与 tick 自动重试(否则每 30s 弹一次浏览器),要用户在队列页
  // 主动重置才会重新入队 —— 标签必须让人看出「该我动手了」。
  //
  // ⚠️ 标签**不能写成「待扫码登录」**(原先就是):这个状态现在有**三种来历** ——
  //   ① 插件要求扫码登录(`publisher.ts` 的 ensureSession);
  //   ② 执行中断超过 5 分钟没更新(`extensionPublishRepo` 的 get);
  //   ③ **提交结果未确认**(`unknown` 阶段落回来,2026-09-24 无人值守首跑就是这一种)。
  // 写成「扫码」时,③ 会显示成「待扫码登录」而同一行的消息说「未确认平台已接收提交 ——
  // 请核对结果」,两条提示互相矛盾。**具体原因由那一行的消息说**,标签只负责「该你了」。
  waiting_user_action: { variant: "warning", label: "要你处理" },
};

/** 未知状态兜底:后端加了新状态而前端还没发版时,至少把原始值显示出来,不要空白 */
export function jobStatusView(status: string): { variant: BadgeVariant; label: string } {
  return (JOB_STATUS_MAP as Record<string, { variant: BadgeVariant; label: string }>)[status]
    ?? { variant: "secondary", label: status };
}
