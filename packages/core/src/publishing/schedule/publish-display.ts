import type { PublishJob, PublishJobStatusName } from "../../types";
import type { PublishPhase } from "./extension-publish";

/**
 * 台账上**显示的**状态 —— 把两套状态机归一到一组口径。
 *
 * 这套东西的由来:一条发布任务有两个真相来源 ——
 *
 * - `job.status`:调度器写的(`queued` / `uploading` / `platform_reviewing` / …);
 * - `payload.extension.phase`:插件回报的(`preparing` / `uploading` / `submitting` / …),
 *   **更细**:「正在准备」「正在提交」只有它知道。
 *
 * 原先这件事由渲染层自己按「有没有 `payload.extension`」分叉 —— 同一个页面上于是并存两套说法
 * (`published` 与「发布成功」、「failed_retry」与「结果待确认」),而两者的语义并不总对得上。
 * 归一到 core 之后,页面只认一种口径,两边也不会各改各的。
 */
export type PublishDisplayState =
  | "queued"
  | "preparing"
  | "uploading"
  | "submitting"
  | "platform_reviewing"
  | "published"
  | "needs_action"
  | "failed";

export const PUBLISH_DISPLAY_LABELS: Record<PublishDisplayState, string> = {
  queued: "待发",
  preparing: "正在准备",
  uploading: "正在上传",
  submitting: "正在提交",
  platform_reviewing: "平台上",
  published: "已发布",
  needs_action: "要你处理",
  failed: "失败",
};

/**
 * 插件回报的 phase → 展示态。**写成 `Record` 是有意的**:新增一个 phase 时这里必须补键,
 * 否则编译就红 —— 漏了的那一个会在界面上显示成 undefined,而那种错没人会主动去看。
 *
 * `unknown`(结果待确认)归到「要你处理」:它不是失败(可能已经发出去了),但它确实需要人去看一眼 ——
 * 这是这个状态唯一诚实的说法。
 */
const BY_PHASE: Record<PublishPhase, PublishDisplayState> = {
  preparing: "preparing",
  uploading: "uploading",
  submitting: "submitting",
  reviewing: "platform_reviewing",
  published: "published",
  needs_action: "needs_action",
  unknown: "needs_action",
};

/** 调度器写的 job.status → 展示态 */
const BY_STATUS: Record<PublishJobStatusName, PublishDisplayState> = {
  queued: "queued",
  uploading: "uploading",
  platform_reviewing: "platform_reviewing",
  published: "published",
  failed_retry: "failed",
  failed_abandoned: "failed",
  waiting_user_action: "needs_action",
};

/**
 * 这条 job 现在该显示成什么。
 *
 * **插件任务以 `payload.extension.phase` 为准**(它更细),其余以 `job.status` 为准。
 */
export function publishDisplayState(job: Pick<PublishJob, "status" | "payload">): PublishDisplayState {
  const phase = job.payload.extension?.phase;
  return phase ? BY_PHASE[phase] : BY_STATUS[job.status];
}

/** 「还没发出去」的那些展示态 —— 台账的「进行中」一档用它筛 */
export const IN_FLIGHT_DISPLAY_STATES: PublishDisplayState[] = ["queued", "preparing", "uploading", "submitting"];

/** 判「当前 / 已失效」只需要这三个字段,`PublishRecord` 天然满足 */
export type RecordLike = { id: string; publishedAt: number; deletedAt?: number | null; replacesRecordId?: string | null };

/**
 * 一个任务里**当前**那条 —— 界面该只拿一条出来用的地方都走这里。
 *
 * 一个任务会有多条记录(删了重发、被新的顶掉,历史是有意保留的),所以「拿哪条」是个
 * 到处都要回答的问题。原先台账与数据中心各写各的,口径已经漂了:台账写
 * `records.find(r => !r.deletedAt) ?? records[0]`,数据中心干脆把 7 条全铺出来 ——
 * 同一个任务在两页里条数不一样,用户看到的就是「7 个选项 vs 5 行」。
 *
 * 入参是 `{ record, … }` 包装而不是裸记录:两个调用点(发布台账、数据中心)拿到的都是
 * `publishes/overview` 那种 `{ record, task, latestMetric }`,选完还要用外边那层。
 *
 * 口径:优先**未标删的最新一条**;全被标删时退回最新一条 —— 那时界面仍要能看见它
 * (标着「已删除」),凭空消失比显示一条失效的更让人困惑。
 *
 * **不排序**是故意的:`publishes/overview` 已按 `publishedAt desc` 返回,排序在那里做一次
 * 就够;这里再排会让调用方以为顺序无所谓,而它其实有所谓。
 */
export function currentItem<T extends { record: RecordLike }>(items: T[]): T | null {
  return items.find((i) => !i.record.deletedAt) ?? items[0] ?? null;
}

/**
 * 这条记录是不是**被同一任务的新作品顶掉了**。
 *
 * 判据是「有别的记录指着它」(`replacesRecordId`),不是它自己有没有 `deletedAt` ——
 * 两个标志回答的是两个问题:「用户确认平台上删了」与「被新的替换了」。
 * 台账原先用 `record.replacesRecordId === undefined` 区分这两者,而服务端给的未设置值是
 * **`null`**,那个条件恒假,于是「已替换」这个标签**一次都没显示过**(2026-09-24 实机)。
 */
export function isSuperseded(record: RecordLike, siblings: RecordLike[]): boolean {
  return siblings.some((r) => r.id !== record.id && r.replacesRecordId === record.id);
}
