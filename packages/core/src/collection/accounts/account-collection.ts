import { validateCreatorOverview, type CreatorOverview } from "../../accounts/coaching/creator-overview";
import { parseVisibleCount, PLATFORM_ID_PATTERNS, type MetricSample } from "./collection";

export const ACCOUNT_KEYS = ["followerCount", "followingCount", "noteCount", "totalLikes"] as const;
export type AccountMetric = (typeof ACCOUNT_KEYS)[number];

/** 小红书保留 account-v1；抖音使用带平台字段的 account-v2（插件 0.8.65+）。 */
export const ACCOUNT_READ_VERSION = "account-v1" as const;
export type AccountReadProtocolVersion = typeof ACCOUNT_READ_VERSION | "account-v2";

export interface AccountReadTask {
  platform?: "xiaohongshu" | "douyin";
  accountName?: string;
  protocolVersion: AccountReadProtocolVersion;
  taskId: string;
  expectedAccountId: string;
}
export interface AccountReadResult {
  platform?: "xiaohongshu" | "douyin";
  protocolVersion: AccountReadProtocolVersion;
  taskId: string;
  sourceAccountId: string;
  loggedAccountId: string;
  metrics: Record<AccountMetric, MetricSample>;
  creatorOverview?: CreatorOverview;
}

/** 校验单条 AccountReadResult(input 通常是 IPC / chrome message raw)。
 *  复用 collection 的 strict 白名单模式:精确字段数 + regex + 类型校验。
 *  校验失败抛 Error,调用方转 ok:false 透出。 */
export function validateAccountReadResult(input: unknown): AccountReadResult {
  const keys = ["protocolVersion", "taskId", "sourceAccountId", "loggedAccountId", "metrics"];
  if (object(input) && input.protocolVersion === "account-v2") keys.push("platform");
  if (object(input) && Object.hasOwn(input, "creatorOverview")) keys.push("creatorOverview");
  if (!object(input) || !onlyKeys(input, keys)) throw new Error("账号采集字段不合法");
  if (input.protocolVersion !== ACCOUNT_READ_VERSION && input.protocolVersion !== "account-v2") throw new Error("账号采集协议不兼容,请升级插件至 0.3.0+");
  const platform = input.protocolVersion === "account-v2" ? input.platform : "xiaohongshu";
  if (platform !== "xiaohongshu" && platform !== "douyin") throw new Error("账号采集平台不合法");
  for (const k of ["taskId"]) {
    if (typeof input[k] !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(input[k])) throw new Error("账号任务标识不合法");
  }
  for (const k of ["sourceAccountId", "loggedAccountId"]) {
    if (typeof input[k] !== "string" || !PLATFORM_ID_PATTERNS[platform].account.test(input[k])) throw new Error("账号身份标识不合法");
  }
  if (!object(input.metrics) || !onlyKeys(input.metrics, ACCOUNT_KEYS)) throw new Error("账号指标字段不合法");
  for (const k of ACCOUNT_KEYS) {
    const sample = input.metrics[k];
    if (!object(sample) || !onlyKeys(sample, ["value", "rawText", "precision", "missingReason"])) throw new Error("账号指标格式不合法");
    if (sample.rawText !== null && (typeof sample.rawText !== "string" || sample.rawText.length > 64)) throw new Error("账号指标原文过长或不合法");
    const parsed = parseVisibleCount(sample.rawText as string | null);
    if (parsed.value !== sample.value || parsed.precision !== sample.precision || parsed.missingReason !== sample.missingReason) throw new Error("账号指标与原文不一致");
  }
  if (input.creatorOverview !== undefined) {
    const overview=validateCreatorOverview(input.creatorOverview);
    if(overview.channel !== platform || overview.sourceAccountId!==input.sourceAccountId) throw Error("总体指标账号不一致");
  }
  return input as unknown as AccountReadResult;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function onlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k));
}

/** 账号表尚无精度列；只提交精确值，不将约数或不可见指标写成精确快照。 */
export function accountStatsPatch(raw: unknown, task: AccountReadTask): Partial<Record<AccountMetric, number>> & { creatorOverview?: CreatorOverview } {
  const r = validateAccountReadResult(raw);
  if (r.protocolVersion !== task.protocolVersion || (r.platform ?? "xiaohongshu") !== (task.platform ?? "xiaohongshu")) throw new Error("账号采集平台或协议不一致");
  // schema 已校验;语义校验保留 3 元组:确认浏览器登录账号 = 任务账号 = 主页账号
  if (r.taskId !== task.taskId || r.sourceAccountId !== task.expectedAccountId || r.loggedAccountId !== task.expectedAccountId) throw new Error("浏览器登录账号或主页与 Gravity 账号不一致");
  const patch: Partial<Record<AccountMetric, number>> & { creatorOverview?: CreatorOverview } = {};
  if (r.creatorOverview) patch.creatorOverview = r.creatorOverview;
  for (const key of ACCOUNT_KEYS) {
    const parsed = r.metrics[key];
    if (parsed.precision === "exact" && parsed.value !== null) patch[key] = parsed.value;
  }
  if (!Object.keys(patch).length) throw new Error("主页未显示可保存的精确指标；约数、不可见指标和“获赞与收藏”合计不会覆盖原数据");
  return patch;
}
