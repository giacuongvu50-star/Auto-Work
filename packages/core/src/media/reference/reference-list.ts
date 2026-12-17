/**
 * 参考收藏列表协议(reference-list-v2)
 *
 * v1 只服务小红书：账号 / 作品 / 作者 id 全部按 24 位 hex 校验，任务里也没有平台字段。
 * v2 把平台显式写进任务与结果，并按 `PLATFORM_ID_PATTERNS` 分平台校验：
 * 小红书仍是 24 位 hex，抖音是 sec_uid + aweme_id。
 *
 * 仍然沿用 account-collection 的 strict 白名单模式：只接受页面真实可见的字段，
 * 不接受 Cookie、原始 HTML 或任意附加字段。Windows Named Pipe 与 macOS Unix Socket
 * 共用 128KB 帧，结果在返回前按 96KB 预算校验。
 */
import { COLLECTION_FRAME_MAX_BYTES, PLATFORM_ID_PATTERNS, idParserFor } from "../../collection/accounts/collection";

export const REFERENCE_LIST_VERSION = "reference-list-v2" as const;
export const REFERENCE_LIST_MAX_RESULT_BYTES = Math.floor(COLLECTION_FRAME_MAX_BYTES * 0.75);
export type ReferenceListProtocolVersion = typeof REFERENCE_LIST_VERSION;
export type ReferenceListPlatform = "xiaohongshu" | "douyin";
/** 收藏里既有视频也有图文；不要把所有收藏都写成视频资产。 */
export type ReferenceListItemKind = "video" | "image";

export interface ReferenceListTask {
  protocolVersion: ReferenceListProtocolVersion;
  taskId: string;
  platform: ReferenceListPlatform;
  expectedAccountId: string;
  accountName?: string;
  /** 最多拉多少条；不传时默认 20，上限 50。 */
  limit?: number;
  /** 平台收藏分页 cursor；当前首版只读第一页，保留字段供后续扩展。 */
  cursor?: string;
}

/** 单条参考作品(desktop 端 CollectedItem 的协议形状) */
export interface ReferenceListItem {
  platformNoteId: string;
  platformUrl: string;
  title: string;
  kind: ReferenceListItemKind;
  authorId?: string;
  authorName?: string;
  thumbnailUrl?: string;
  likes?: number;
  collects?: number;
  comments?: number;
  /** 抓取时刻 epoch ms */
  collectedAt: number;
}

export interface ReferenceListResult {
  protocolVersion: ReferenceListProtocolVersion;
  taskId: string;
  platform: ReferenceListPlatform;
  sourceAccountId: string;
  loggedAccountId: string;
  items: ReferenceListItem[];
  /** 下次拉取的 cursor；null = 当前页已结束。 */
  nextCursor: string | null;
  /** 实际读取的页面，仅用于回看与排查改版。 */
  sourcePage?: string;
  adapterVersion?: string;
  capturedAt?: number;
  loginState?: "logged-in" | "unknown";
}

const TASK_KEYS = ["protocolVersion", "taskId", "platform", "expectedAccountId", "accountName", "limit", "cursor"] as const;
const RESULT_KEYS = [
  "protocolVersion", "taskId", "platform", "sourceAccountId", "loggedAccountId",
  "items", "nextCursor", "sourcePage", "adapterVersion", "capturedAt", "loginState",
] as const;
const ITEM_KEYS = [
  "platformNoteId", "platformUrl", "title", "kind", "authorId", "authorName",
  "thumbnailUrl", "likes", "collects", "comments", "collectedAt",
] as const;
const PLATFORM_HOMES: Record<ReferenceListPlatform, readonly string[]> = {
  xiaohongshu: ["www.xiaohongshu.com", "xiaohongshu.com"],
  douyin: ["www.douyin.com"],
};

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function allowedKeys(value: Record<string, unknown>, allowed: readonly string[], required: readonly string[]): boolean {
  const set = new Set(allowed);
  return Object.keys(value).every(key => set.has(key)) && required.every(key => Object.hasOwn(value, key));
}
function isPlatform(value: unknown): value is ReferenceListPlatform {
  return value === "xiaohongshu" || value === "douyin";
}
function isKind(value: unknown): value is ReferenceListItemKind {
  return value === "video" || value === "image";
}
function nonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Number.isSafeInteger(value) && value >= 0;
}
function idText(value: unknown, max = 200): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : null;
}
function safeHttpsUrl(value: unknown, max = 4096): string | null {
  if (typeof value !== "string" || value.length > max) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port ? url.href : null;
  } catch {
    return null;
  }
}
function platformPage(value: unknown, platform: ReferenceListPlatform): string | null {
  const url = safeHttpsUrl(value);
  if (!url) return null;
  return PLATFORM_HOMES[platform].includes(new URL(url).hostname) ? url : null;
}
function contentIdOf(url: string, platform: ReferenceListPlatform): string | null {
  return idParserFor(platform)?.content(url) ?? null;
}

/** 插件侧也调用这一份校验，避免任务字段在两端漂移。 */
export function validateReferenceListTask(input: unknown): ReferenceListTask {
  if (!object(input) || !allowedKeys(input, TASK_KEYS, ["protocolVersion", "taskId", "platform", "expectedAccountId"])) {
    throw new Error("参考任务字段不合法");
  }
  if (input.protocolVersion !== REFERENCE_LIST_VERSION) throw new Error("参考列表协议不兼容，请升级插件");
  if (typeof input.taskId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.taskId)) throw new Error("参考任务标识不合法");
  if (!isPlatform(input.platform)) throw new Error("参考平台不合法");
  const accountPattern = PLATFORM_ID_PATTERNS[input.platform].account;
  if (typeof input.expectedAccountId !== "string" || !accountPattern.test(input.expectedAccountId)) throw new Error("参考账号标识不合法");
  if (input.accountName !== undefined && (typeof input.accountName !== "string" || input.accountName.length > 100)) throw new Error("参考账号名称不合法");
  if (input.limit !== undefined && (!Number.isInteger(input.limit) || (input.limit as number) < 1 || (input.limit as number) > 50)) throw new Error("参考条数须在 1 至 50 之间");
  if (input.cursor !== undefined && (typeof input.cursor !== "string" || input.cursor.length > 200)) throw new Error("参考分页标识不合法");
  return {
    protocolVersion: REFERENCE_LIST_VERSION,
    taskId: input.taskId,
    platform: input.platform,
    expectedAccountId: input.expectedAccountId,
    ...(input.accountName !== undefined ? { accountName: input.accountName as string } : {}),
    ...(input.limit !== undefined ? { limit: input.limit as number } : {}),
    ...(input.cursor !== undefined ? { cursor: input.cursor as string } : {}),
  };
}

/**
 * 严格校验插件返回，并做平台 id / URL 一致性检查。
 * 失败 throw，调用方转 ok:false 透出；不接受任何“模型补”的字段。
 */
export function validateReferenceListResult(input: unknown, task: ReferenceListTask): ReferenceListResult {
  if (!object(input) || !allowedKeys(input, RESULT_KEYS, [
    "protocolVersion", "taskId", "platform", "sourceAccountId", "loggedAccountId", "items", "nextCursor",
  ])) throw new Error("参考列表字段不合法");
  if (input.protocolVersion !== REFERENCE_LIST_VERSION) throw new Error("参考列表协议不兼容，请升级插件");
  if (input.taskId !== task.taskId) throw new Error("参考任务 id 不匹配");
  if (!isPlatform(input.platform) || input.platform !== task.platform) throw new Error("参考列表平台与任务不一致");
  const platform = input.platform;
  const accountPattern = PLATFORM_ID_PATTERNS[platform].account;
  const contentPattern = PLATFORM_ID_PATTERNS[platform].content;
  for (const key of ["sourceAccountId", "loggedAccountId"] as const) {
    if (typeof input[key] !== "string" || !accountPattern.test(input[key])) throw new Error(`参考列表${key === "sourceAccountId" ? "来源" : "登录"}账号不合法`);
    if (input[key] !== task.expectedAccountId) throw new Error("参考列表账号与 Gravity 所选账号不一致");
  }
  if (input.sourcePage !== undefined && !platformPage(input.sourcePage, platform)) throw new Error("参考来源页面不合法");
  if (input.adapterVersion !== undefined && (typeof input.adapterVersion !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.adapterVersion))) throw new Error("参考适配器版本不合法");
  if (input.capturedAt !== undefined && (typeof input.capturedAt !== "number" || !Number.isFinite(input.capturedAt) || input.capturedAt <= 0)) throw new Error("参考读取时间不合法");
  if (input.loginState !== undefined && input.loginState !== "logged-in" && input.loginState !== "unknown") throw new Error("参考登录状态不合法");
  if (!Array.isArray(input.items) || input.items.length > 50) throw new Error("参考条目数量不合法");
  if (task.limit !== undefined && input.items.length > task.limit) throw new Error("参考条目超过请求上限");

  const seen = new Set<string>();
  const items = input.items.map((raw, index) => {
    if (!object(raw) || !allowedKeys(raw, ITEM_KEYS, ["platformNoteId", "platformUrl", "title", "kind", "collectedAt"])) {
      throw new Error(`参考条目 ${index + 1} 字段不合法`);
    }
    const platformNoteId = idText(raw.platformNoteId, 200);
    if (!platformNoteId || !contentPattern.test(platformNoteId)) throw new Error(`参考条目 ${index + 1} 作品编号不合法`);
    if (seen.has(platformNoteId)) throw new Error("参考条目重复");
    seen.add(platformNoteId);
    const platformUrl = safeHttpsUrl(raw.platformUrl, 2000);
    if (!platformUrl || contentIdOf(platformUrl, platform) !== platformNoteId) throw new Error(`参考条目 ${index + 1} 链接不合法`);
    if (typeof raw.title !== "string" || !raw.title.trim() || raw.title.length > 200) throw new Error(`参考条目 ${index + 1} 标题不合法`);
    if (!isKind(raw.kind)) throw new Error(`参考条目 ${index + 1} 形式不合法`);
    if (raw.authorId !== undefined) {
      if (typeof raw.authorId !== "string" || raw.authorId.length > 200) throw new Error(`参考条目 ${index + 1} 作者编号不合法`);
      if (platform === "xiaohongshu" && !PLATFORM_ID_PATTERNS.xiaohongshu.account.test(raw.authorId)) throw new Error(`参考条目 ${index + 1} 作者编号不合法`);
    }
    if (raw.authorName !== undefined && (typeof raw.authorName !== "string" || raw.authorName.length > 100)) throw new Error(`参考条目 ${index + 1} 作者名称不合法`);
    const thumbnailUrl = raw.thumbnailUrl === undefined ? undefined : safeHttpsUrl(raw.thumbnailUrl);
    if (raw.thumbnailUrl !== undefined && !thumbnailUrl) throw new Error(`参考条目 ${index + 1} 封面地址不合法`);
    for (const key of ["likes", "collects", "comments"] as const) {
      if (raw[key] !== undefined && !nonNegative(raw[key])) throw new Error(`参考条目 ${index + 1} ${key} 不合法`);
    }
    if (!nonNegative(raw.collectedAt) || raw.collectedAt <= 0 || raw.collectedAt > Date.now() + 60_000) {
      throw new Error(`参考条目 ${index + 1} 采集时间不合法`);
    }
    return {
      platformNoteId,
      platformUrl,
      title: raw.title.trim(),
      kind: raw.kind,
      ...(raw.authorId !== undefined ? { authorId: raw.authorId as string } : {}),
      ...(raw.authorName !== undefined ? { authorName: raw.authorName as string } : {}),
      ...(thumbnailUrl ? { thumbnailUrl } : {}),
      ...(raw.likes !== undefined ? { likes: raw.likes as number } : {}),
      ...(raw.collects !== undefined ? { collects: raw.collects as number } : {}),
      ...(raw.comments !== undefined ? { comments: raw.comments as number } : {}),
      collectedAt: raw.collectedAt,
    } satisfies ReferenceListItem;
  });
  if (input.nextCursor !== null && (typeof input.nextCursor !== "string" || input.nextCursor.length > 200)) {
    throw new Error("参考分页标识不合法");
  }
  const result: ReferenceListResult = {
    protocolVersion: REFERENCE_LIST_VERSION,
    taskId: task.taskId,
    platform,
    sourceAccountId: input.sourceAccountId as string,
    loggedAccountId: input.loggedAccountId as string,
    items,
    nextCursor: input.nextCursor as string | null,
    ...(input.sourcePage !== undefined ? { sourcePage: input.sourcePage as string } : {}),
    ...(input.adapterVersion !== undefined ? { adapterVersion: input.adapterVersion as string } : {}),
    ...(input.capturedAt !== undefined ? { capturedAt: input.capturedAt as number } : {}),
    ...(input.loginState !== undefined ? { loginState: input.loginState as "logged-in" | "unknown" } : {}),
  };
  if (new TextEncoder().encode(JSON.stringify(result)).length > REFERENCE_LIST_MAX_RESULT_BYTES) {
    throw new Error("参考列表结果过大，超出本机通信帧上限，请减少条数后重试");
  }
  return result;
}
