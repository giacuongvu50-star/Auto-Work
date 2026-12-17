// 引力场 Gravity · 自动发布事件类型(渲染层 mirror,评审 #177)
//
// preload `PublishEventView` 跨进程不可 import(渲染层只是消费者),
// 这里本地 mirror,handler 参数直接用 `as PublishEventView`(或本地 discriminated union 类型)。
// 如有重命名,需同步修改 apps/desktop/src/preload/index.ts + apps/desktop/src/main/publish/delivery/publish-events.ts。

export type PublishEventView =
  | {
      type: "job-queued";
      job: {
        id: string;
        taskId: string;
        accountId: string;
        channel: string;
        status: string;
        scheduledAt: number;
        createdAt: number;
      };
    }
  | { type: "job-started"; jobId: string }
  | { type: "job-progress"; jobId: string; status: string; message?: string }
  | { type: "job-success"; jobId: string; noteUrl: string }
  | { type: "job-failed"; jobId: string; error: string; willRetry: boolean }
  | { type: "health-degraded"; accountId: string; dropPct: number; noteUrl?: string }
  | { type: "consent-needed"; accountId: string; message: string };

/** subscribe handler 适配:把 unknown 安全 narrow 成 PublishEventView */
export function asPublishEvent(evt: unknown): PublishEventView | null {
  if (!evt || typeof evt !== "object" || !("type" in evt)) return null;
  const e = evt as { type?: string };
  if (typeof e.type !== "string") return null;
  const allowed = new Set([
    "job-queued",
    "job-started",
    "job-progress",
    "job-success",
    "job-failed",
    "health-degraded",
    "consent-needed",
  ]);
  return allowed.has(e.type) ? (evt as PublishEventView) : null;
}