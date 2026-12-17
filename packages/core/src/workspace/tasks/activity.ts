// 引力场 Gravity · 「最近发生了什么」的时间线(docs/45)
//
// ## 为什么不建事件表
//
// 直觉做法是新开一张 events 表,把 `publish:event` / 工具执行那些事件记下来。但那样有个
// 致命的第一印象问题:**装完打开还是空的** —— 新表只能从"现在"开始记,而用户打开指挥中心
// 想看的恰恰是"我这几天干了什么"。一个永远显示「暂无动态」的动态流,比没有更显得死。
//
// 所以这里**从已经落库的数据推导**:内容有 createdAt、发布记录有 publishedAt、尝试有
// finishedAt、指标快照有 capturedAt、账号有 lastStatsSyncAt、周报有 createdAt。
// 这些时间戳本来就在,把它们合成一条倒序的流即可 —— 零新增存储,历史天然就有。
//
// 代价要说清:**过程性的事进不来**(工具跑了多久、重试了几次中间态),因为它们没落库。
// 这一版不追它们;真需要时再叠一层"本次运行中的实时事件",而不是回头去建表。
//
// ## 纪律
//
// - **不编时间**:缺时间戳的条目直接不进流(宁可少一条,也不给它一个猜的时刻);
// - **不重复说同一件事**:一条发布记录与它成功的那次尝试是同一件事,以记录为准,
//   尝试只取失败的(失败是独立信息,而且它不会产生记录);
// - **每条都要能点回去**:说了「发布失败」却没法跳到那条任务,等于只制造焦虑。

import type {
  Channel,
  GeneratedContent,
  MediaAccount,
  Plan,
  PlanTask,
  PublishJob,
  PublishOverviewItem,
  WeeklyReview,
} from "../../types";
import { CHANNEL_LABELS } from "../../types";

export type ActivityKind =
  | "plan-created"
  | "content-generated"
  | "published"
  | "publish-failed"
  | "metrics-captured"
  | "account-synced"
  | "weekly-review";

export interface ActivityItem {
  id: string;
  /** 发生时刻(毫秒) */
  at: number;
  kind: ActivityKind;
  title: string;
  detail?: string;
  channel?: Channel;
  /** 点它跳哪儿 —— 页面 id 与要定位的对象 */
  target?: { page: string; recordId?: string; taskId?: string; contentId?: string };
}

export interface ActivityInput {
  plan?: { plan: Plan; tasks: PlanTask[] } | null;
  contents?: GeneratedContent[];
  overview?: PublishOverviewItem[];
  jobs?: PublishJob[];
  accounts?: MediaAccount[];
  reviews?: WeeklyReview[];
}

const FAILED_STATUSES = new Set(["failed_retry", "failed_abandoned"]);

/** 标题截断:一条动态是一行,长标题会把时间和渠道挤出去 */
function short(text: string | undefined | null, limit = 24): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  return t.length > limit ? `${t.slice(0, limit)}…` : t;
}

function channelLabel(channel: Channel | undefined): string {
  return channel ? CHANNEL_LABELS[channel] ?? channel : "";
}

/**
 * 把各处已落库的时间戳合成一条倒序时间线。
 *
 * `limit` 只截断**结果**,不影响排序 —— 先全部合并排好再截,否则某一类数据多的时候
 * 会把别的类别整体挤掉(比如 20 条内容把唯一一次发布顶没了)。
 */
export function buildActivityFeed(input: ActivityInput, limit = 30): ActivityItem[] {
  const items: ActivityItem[] = [];
  const topicOf = new Map<string, string>();
  for (const task of input.plan?.tasks ?? []) topicOf.set(task.id, task.topic);

  // 计划:一条就够(它是"这一轮开始了"的锚点)
  if (input.plan?.plan?.createdAt) {
    items.push({
      id: `plan:${input.plan.plan.id}`,
      at: input.plan.plan.createdAt,
      kind: "plan-created",
      title: `保存了执行计划(${input.plan.tasks.length} 条任务)`,
      target: { page: "calendar" },
    });
  }

  for (const content of input.contents ?? []) {
    if (!content.createdAt) continue;
    const topic = content.taskId ? topicOf.get(content.taskId) : undefined;
    items.push({
      id: `content:${content.id}`,
      at: content.createdAt,
      kind: "content-generated",
      title: `生成了内容${topic ? `《${short(topic)}》` : ""}`,
      detail: `${channelLabel(content.channel)} · ${content.variants.length} 个方案`,
      channel: content.channel,
      target: { page: "review", contentId: content.id, taskId: content.taskId },
    });
  }

  for (const item of input.overview ?? []) {
    const { record, task, latestMetric } = item;
    if (record.publishedAt) {
      items.push({
        id: `pub:${record.id}`,
        at: record.publishedAt,
        kind: "published",
        title: `发布到${channelLabel(record.channel)}${task?.topic ? `:《${short(task.topic)}》` : ""}`,
        detail: record.url,
        channel: record.channel,
        target: { page: "queue", recordId: record.id, taskId: task?.id },
      });
    }
    if (latestMetric?.capturedAt) {
      const nums = [
        latestMetric.views !== undefined ? `阅读 ${latestMetric.views}` : "",
        latestMetric.likes !== undefined ? `赞 ${latestMetric.likes}` : "",
        latestMetric.comments !== undefined ? `评论 ${latestMetric.comments}` : "",
      ].filter(Boolean).join(" · ");
      items.push({
        id: `metric:${latestMetric.id}`,
        at: latestMetric.capturedAt,
        kind: "metrics-captured",
        title: `采集到数据${task?.topic ? `:《${short(task.topic)}》` : ""}`,
        // 没有任何数字时说清是"读到了但都是空",而不是伪装成一次有效采集
        detail: nums || "这次没读到可用数字",
        channel: record.channel,
        target: { page: "data", recordId: record.id },
      });
    }
  }

  // 尝试**只取失败的**:成功的那次与上面的发布记录是同一件事,说两遍等于把一次成功
  // 说成两次(而且两条时间还差几秒,看起来像出了什么问题)
  for (const job of input.jobs ?? []) {
    if (!FAILED_STATUSES.has(job.status)) continue;
    const at = job.finishedAt ?? job.createdAt;
    if (!at) continue;
    const topic = topicOf.get(job.taskId);
    items.push({
      id: `job:${job.id}`,
      at,
      kind: "publish-failed",
      title: `发布失败${topic ? `:《${short(topic)}》` : ""}`,
      detail: short(job.lastError, 40) || undefined,
      channel: job.channel,
      target: { page: "queue", taskId: job.taskId },
    });
  }

  for (const account of input.accounts ?? []) {
    if (!account.lastStatsSyncAt) continue;
    items.push({
      id: `acct:${account.id}:${account.lastStatsSyncAt}`,
      at: account.lastStatsSyncAt,
      kind: "account-synced",
      title: `刷新了账号数据:${short(account.displayName, 16)}`,
      detail: account.followerCount !== null && account.followerCount !== undefined ? `粉丝 ${account.followerCount}` : undefined,
      channel: account.channel,
      target: { page: "accounts" },
    });
  }

  for (const review of input.reviews ?? []) {
    if (!review.createdAt) continue;
    items.push({
      id: `weekly:${review.id}`,
      at: review.createdAt,
      kind: "weekly-review",
      title: `生成了周复盘${review.weekStart ? `(${review.weekStart} 起)` : ""}`,
      target: { page: "weekly" },
    });
  }

  return items.sort((a, b) => b.at - a.at).slice(0, limit);
}

/**
 * 相对时间。**`now` 由调用方传** —— 组件里直接取 `Date.now()` 就没法测,
 * 而"刚刚/3 分钟前"这种文案恰恰最容易在边界上写错。
 */
export function describeActivityTime(at: number, now: number): string {
  const diff = Math.max(0, now - at);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const day = Math.floor(hour / 24);
  if (day < 7) return `${day} 天前`;
  const d = new Date(at);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
