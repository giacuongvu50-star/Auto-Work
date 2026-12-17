import { unattendedExecutorOf } from "../../platforms/registry";
import type { Channel, PublishJob } from "../../types";

/**
 * 一条**排队中的**任务卡在哪一步 —— 与 `publisher.ts` 的 `runChannel` / `runExtensionJobs`
 * 逐条对应。
 *
 * 这一段原先在界面上完全看不见:任务静静躺在队列里,用户不知道是「还没到点」还是
 * 「这个渠道根本不会自动发」还是「等着你同意条款」。判据散在调度器里,这里把它**说出来**
 * (docs/41 §2.2 的「调度视图」)。
 *
 * 顺序就是闸门顺序,别调:先问渠道有没有这个能力,再问开关,再问同意,最后才看时间。
 * 调到后面会出现「明明是渠道不支持,却告诉用户『还没到点』」这种误导。
 */
export type PublishHoldKind =
  | "channel-not-automatic"
  | "channel-off"
  | "needs-consent"
  | "rescheduled"
  | "dispatch-error"
  | "waiting"
  | "plugin-offline";

export function publishHold(
  job: Pick<PublishJob, "channel" | "scheduledAt" | "lastError" | "payload">,
  ctx: { channelEnabled: boolean; accountNeedsConsent: boolean; pluginAvailable: boolean; now: number },
): PublishHoldKind | null {
  // 能力位是**先决**的:没有任何可用执行器的渠道,那里的排队任务不是
  // 「在等」,是**不会**自动发出去 —— 必须说清,否则用户会一直等一个不会发生的事。
  // 判据走 `unattendedExecutorOf`(两条路都算),别自己写 `hasCapability(…, "autoPublishXxx")`
  // —— 那样加执行器时这里会漏。
  if (!unattendedExecutorOf(job.channel)) return "channel-not-automatic";
  if (!ctx.channelEnabled) return "channel-off";
  if (ctx.accountNeedsConsent) return "needs-consent";
  // 被顺延过的痕迹:`publisher` 推到次日 9 点时会把原因写进 lastError(如「今日频率已达上限」)
  if (job.lastError) return /今日频率已达上限.*次日/.test(job.lastError) ? "rescheduled" : "dispatch-error";
  if (job.scheduledAt > ctx.now) return "waiting";
  // **到点之后才谈条件**:没到点时真正的答案就是「还没到点」,这时候说「插件没连」会让用户
  // 白跑一趟去开浏览器(而他开了也没用,时候没到)。
  //
  // 只对**插件路径**的任务判:playwright 那条自己开浏览器,插件连不连跟它无关
  // (docs/41 §3.2 起 `dispatch` 在入队时就定死了,这里读它而不是再算一次执行器)。
  if (job.payload.dispatch === "extension" && !ctx.pluginAvailable) return "plugin-offline";
  // 什么都不挡 —— 下一轮 tick 就会拣它
  return null;
}

/**
 * 「前提不满足」最多等到什么时候(docs/41 §3.3)。
 *
 * 为什么要有个截止:浏览器没开、插件没连不是这条任务的错,所以它**留在 `queued` 一轮轮重试**
 * —— 但无限等下去等于把任务**静默丢掉**。用户过两天回来看到的是一条「待发」,而计划时刻是
 * 上周二,没有任何人告诉他那天根本没发成。到点转「要你处理」,他才看得见。
 *
 * 默认**当天结束**:计划时刻当天的 23:59:59.999(本地时区)。选当天而不是固定小时数,是因为
 * 「今天该发的东西」过了今天就不该再自动发出去 —— 内容有时效,隔天自动补发是另一种意外。
 *
 * `maxWaitHours` 给按渠道覆盖用(§4 的「截止时间」)。非有限值 / ≤0 一律当没配,走当天结束 ——
 * settings 里存的是字符串,`Number("")` 是 0、`Number("abc")` 是 NaN,不兜底会得到一个
 * **已经过期**的截止时间,于是每条任务一到点就立刻转人工。
 */
export function unattendedDeadline(scheduledAt: number, maxWaitHours?: number | null): number {
  if (typeof maxWaitHours === "number" && Number.isFinite(maxWaitHours) && maxWaitHours > 0) {
    return scheduledAt + maxWaitHours * 3_600_000;
  }
  const end = new Date(scheduledAt);
  end.setHours(23, 59, 59, 999);
  return end.getTime();
}

/** 逐渠道的「最多等多久」设置键(§4:闸门逐渠道各一套;小红书沿用 `_xhs` 老键名惯例) */
export const DEADLINE_HOURS_KEY_BY_CHANNEL: Record<Channel, string> = {
  xiaohongshu: "auto_publish_deadline_hours_xhs",
  zhihu: "auto_publish_deadline_hours_zhihu",
  bilibili: "auto_publish_deadline_hours_bilibili",
  douyin: "auto_publish_deadline_hours_douyin",
};

/** Explicit user schedules must be future instants; omitted means publish now. */
export function validatePublishTime(value: unknown, now = Date.now()): asserts value is number | undefined {
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value <= now || value > 8640000000000000)) {
    throw new Error('请选择未来的有效发布时间');
  }
}
export function assertScheduleEditable(job: Pick<PublishJob, 'status' | 'payload' | 'startedAt' | 'publishRecordId'>): void {
  if (job.status !== 'queued' || job.payload.extension || job.startedAt || job.publishRecordId) {
    throw new Error('任务已开始执行，请刷新队列；当前不能改期或取消排期');
  }
}
