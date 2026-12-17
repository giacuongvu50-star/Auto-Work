import { COLLECTION_FRAME_MAX_BYTES } from '../../collection/accounts/collection';
import type { CreativeHotCompetition, CreativeHotItem, CreativeHotRelatedWork, CreativeHotSnapshot } from '../../providers/creativeHotlists';

/**
 * 登录态热点读取协议（插件 → 桌面）。
 *
 * 与公开榜的区别不是「多一个字段」，而是**来源**：这份数据来自用户自己已登录的创作中心页面，
 * 可能包含相关作品和互动指标；公开榜只有平台公开展示的话题与热度。
 *
 * 协议版本独立于 collection / account / publish：插件与桌面分开分发，老插件不声明
 * `hot-signal-v1` 时桌面继续走公开榜兜底，不会因此认为整条发布链路不可用。
 */
export const HOT_SIGNAL_VERSION = 'hot-signal-v1' as const;
/** Windows Named Pipe 与 macOS Unix Socket 共用 128KB 帧；给外层消息留出余量。 */
export const HOT_SIGNAL_MAX_RESULT_BYTES = Math.floor(COLLECTION_FRAME_MAX_BYTES * 0.75);

/** 按关键词打开平台搜索页；只用于已登录插件读取，不伪造热点排名。 */
export function hotSearchUrl(platform: HotSignalPlatform, query: string): string {
  const keyword = encodeURIComponent(query.trim().slice(0, 100));
  return platform === 'xiaohongshu'
    ? `https://www.xiaohongshu.com/search_result?keyword=${keyword}&type=51`
    : `https://www.douyin.com/search/${keyword}`;
}
export type HotSignalPlatform = 'xiaohongshu' | 'douyin';

export interface HotSignalTask {
  protocolVersion: typeof HOT_SIGNAL_VERSION;
  requestId: string;
  platform: HotSignalPlatform;
  /** 当前档案绑定的平台账号；有值时插件读取前核对登录身份，防止读到别的账号。 */
  expectedAccountId?: string;
  accountName?: string;
  /** 按方向搜索相关热点；有值时插件打开平台搜索页，而不是通用热点页。 */
  query?: string;
}

export interface HotSignalItem {
  id: string;
  title: string;
  url: string;
  /** 页面明确给出排名时才有；没有排名时不要猜。 */
  rank?: number;
  heatText?: string;
  heatValue?: number;
  /** 作品类热点自带封面；话题类没有。 */
  coverUrl?: string;
  kind?: 'topic' | 'video' | 'image' | 'note';
  relatedWorks?: CreativeHotRelatedWork[];
  competition?: CreativeHotCompetition;
}

export interface HotSignalResult {
  protocolVersion: typeof HOT_SIGNAL_VERSION;
  requestId: string;
  platform: HotSignalPlatform;
  /** 实际读取的页面地址，用于回看与排查改版。 */
  sourcePage: string;
  sourceName: string;
  adapterVersion: string;
  capturedAt: number;
  loginState: 'logged-in' | 'unknown';
  items: HotSignalItem[];
}

const PLATFORM_HOSTS: Record<HotSignalPlatform, readonly string[]> = {
  xiaohongshu: ['creator.xiaohongshu.com', 'www.xiaohongshu.com', 'xiaohongshu.com'],
  douyin: ['creator.douyin.com', 'www.douyin.com', 'douyin.com', 'douhot.douyin.com'],
};

const TASK_KEYS = ['protocolVersion', 'requestId', 'platform', 'expectedAccountId', 'accountName', 'query'] as const;
const RESULT_KEYS = ['protocolVersion', 'requestId', 'platform', 'sourcePage', 'sourceName', 'adapterVersion', 'capturedAt', 'loginState', 'items'] as const;
const ITEM_KEYS = ['id', 'title', 'url', 'rank', 'heatText', 'heatValue', 'coverUrl', 'kind', 'relatedWorks', 'competition'] as const;
const WORK_KEYS = ['url', 'title', 'author', 'authorFollowers', 'likes', 'comments', 'collects', 'publishedAt'] as const;
const COMPETITION_KEYS = ['participants', 'views', 'videos', 'avgViews'] as const;

export function validateHotSignalTask(input: unknown): HotSignalTask {
  if (!object(input) || !assertKeys(input, TASK_KEYS, ['protocolVersion', 'requestId', 'platform'])) throw new Error('热点读取任务不合法');
  if (input.protocolVersion !== HOT_SIGNAL_VERSION) throw new Error('热点读取协议不兼容，请升级插件');
  if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.requestId)) throw new Error('热点读取任务标识不合法');
  if (!isPlatform(input.platform)) throw new Error('热点读取平台不合法');
  if (input.expectedAccountId !== undefined && (typeof input.expectedAccountId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.expectedAccountId))) throw new Error('热点读取账号标识不合法');
  if (input.accountName !== undefined && (typeof input.accountName !== 'string' || input.accountName.length > 100)) throw new Error('热点读取账号名称不合法');
  if (input.query !== undefined && (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 100)) throw new Error('热点搜索词不合法');
  return input as unknown as HotSignalTask;
}

export function validateHotSignalResult(input: unknown, task?: HotSignalTask): HotSignalResult {
  if (!object(input) || !onlyAllowed(input, RESULT_KEYS)) throw new Error('热点读取结果字段不合法');
  if (input.protocolVersion !== HOT_SIGNAL_VERSION) throw new Error('热点读取协议不兼容，请升级插件');
  if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.requestId)) throw new Error('热点读取结果标识不合法');
  if (!isPlatform(input.platform)) throw new Error('热点读取平台不合法');
  if (task && (task.requestId !== input.requestId || task.platform !== input.platform)) throw new Error('热点读取结果与任务不匹配');
  const platform = input.platform;
  if (typeof input.sourcePage !== 'string' || !safeUrl(input.sourcePage, platform)) throw new Error('热点读取来源页面不合法');
  if (typeof input.sourceName !== 'string' || !input.sourceName.trim() || input.sourceName.length > 100) throw new Error('热点来源名称不合法');
  if (typeof input.adapterVersion !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.adapterVersion)) throw new Error('热点适配器版本不合法');
  if (typeof input.capturedAt !== 'number' || !Number.isFinite(input.capturedAt) || input.capturedAt <= 0) throw new Error('热点读取时间不合法');
  if (input.loginState !== 'logged-in' && input.loginState !== 'unknown') throw new Error('热点登录状态不合法');
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100) throw new Error('热点条目数量不合法');
  const ids = new Set<string>();
  const items = input.items.map((raw, index) => {
    if (!object(raw) || !assertKeys(raw, ITEM_KEYS, ['id', 'title', 'url'])) throw new Error(`热点条目 ${index + 1} 字段不合法`);
    const id = text(raw.id, 200, `热点条目 ${index + 1} 标识不合法`);
    if (ids.has(id)) throw new Error('热点条目重复');
    ids.add(id);
    const title = text(raw.title, 200, `热点条目 ${index + 1} 标题不合法`);
    const url = raw.url;
    if (typeof url !== 'string' || !safeUrl(url, platform)) throw new Error(`热点条目 ${index + 1} 链接不合法`);
    if (raw.rank !== undefined && (!Number.isInteger(raw.rank) || (raw.rank as number) < 1 || (raw.rank as number) > 1000)) throw new Error(`热点条目 ${index + 1} 排名不合法`);
    if (raw.heatText !== undefined && (typeof raw.heatText !== 'string' || raw.heatText.length > 40)) throw new Error(`热点条目 ${index + 1} 热度原文不合法`);
    if (raw.heatValue !== undefined && !nonNegative(raw.heatValue)) throw new Error(`热点条目 ${index + 1} 热度值不合法`);
    if (raw.coverUrl !== undefined) { if (typeof raw.coverUrl !== 'string' || !/^https:\/\//.test(raw.coverUrl) || raw.coverUrl.length > 2048) throw new Error(`热点条目 ${index + 1} 封面不合法`); }
    if (raw.kind !== undefined && !['topic', 'video', 'image', 'note'].includes(raw.kind as string)) throw new Error(`热点条目 ${index + 1} 形态不合法`);
    const relatedWorks = raw.relatedWorks === undefined ? undefined : validateWorks(raw.relatedWorks, platform, index);
    const competition = raw.competition === undefined ? undefined : validateCompetition(raw.competition, index);
    return {
      id, title, url,
      ...(raw.rank !== undefined ? { rank: raw.rank as number } : {}),
      ...(raw.heatText !== undefined ? { heatText: raw.heatText as string } : {}),
      ...(raw.heatValue !== undefined ? { heatValue: raw.heatValue as number } : {}),
      ...(raw.coverUrl !== undefined ? { coverUrl: raw.coverUrl as string } : {}),
      ...(raw.kind !== undefined ? { kind: raw.kind as 'topic' | 'video' | 'image' | 'note' } : {}),
      ...(relatedWorks ? { relatedWorks } : {}),
      ...(competition ? { competition } : {}),
    } satisfies HotSignalItem;
  });
  const result: HotSignalResult = {
    protocolVersion: HOT_SIGNAL_VERSION,
    requestId: input.requestId,
    platform,
    sourcePage: input.sourcePage,
    sourceName: input.sourceName.trim(),
    adapterVersion: input.adapterVersion,
    capturedAt: input.capturedAt,
    loginState: input.loginState,
    items,
  };
  // 插件结果经 Native Messaging 分帧转发；Windows/macOS 宿主都是 128KB 上限，超限会被直接断开。
  if (new TextEncoder().encode(JSON.stringify(result)).length > HOT_SIGNAL_MAX_RESULT_BYTES) {
    throw new Error('热点读取结果过大，超出本机通信帧上限，请减少条目后重试');
  }
  return result;
}

function validateCompetition(raw: unknown, itemIndex: number): CreativeHotCompetition {
  if (!object(raw) || !assertKeys(raw, COMPETITION_KEYS, [])) throw new Error(`热点条目 ${itemIndex + 1} 竞争数据字段不合法`);
  if (!COMPETITION_KEYS.some(key => raw[key] !== undefined)) throw new Error(`热点条目 ${itemIndex + 1} 竞争数据为空`);
  const competition: CreativeHotCompetition = {};
  for (const key of COMPETITION_KEYS) {
    if (raw[key] === undefined) continue;
    if (!nonNegative(raw[key])) throw new Error(`热点条目 ${itemIndex + 1} 竞争数据 ${key} 不合法`);
    competition[key] = raw[key] as number;
  }
  return competition;
}

function validateWorks(raw: unknown, platform: HotSignalPlatform, itemIndex: number): CreativeHotRelatedWork[] {
  if (!Array.isArray(raw) || raw.length > 20) throw new Error(`热点条目 ${itemIndex + 1} 的相关作品数量不合法`);
  return raw.map((value, index) => {
    if (!object(value) || !assertKeys(value, WORK_KEYS, ['url'])) throw new Error(`热点条目 ${itemIndex + 1} 的相关作品 ${index + 1} 字段不合法`);
    if (typeof value.url !== 'string' || !safeUrl(value.url, platform)) throw new Error(`热点条目 ${itemIndex + 1} 的相关作品链接不合法`);
    for (const key of ['title', 'author', 'publishedAt'] as const) {
      if (value[key] !== undefined && (typeof value[key] !== 'string' || (value[key] as string).length > (key === 'publishedAt' ? 40 : 200))) throw new Error(`热点条目 ${itemIndex + 1} 的相关作品 ${key} 不合法`);
    }
    for (const key of ['authorFollowers', 'likes', 'comments', 'collects'] as const) {
      if (value[key] !== undefined && !nonNegative(value[key])) throw new Error(`热点条目 ${itemIndex + 1} 的相关作品 ${key} 不合法`);
    }
    return {
      url: value.url,
      ...(value.title !== undefined ? { title: value.title as string } : {}),
      ...(value.author !== undefined ? { author: value.author as string } : {}),
      ...(value.authorFollowers !== undefined ? { authorFollowers: value.authorFollowers as number } : {}),
      ...(value.likes !== undefined ? { likes: value.likes as number } : {}),
      ...(value.comments !== undefined ? { comments: value.comments as number } : {}),
      ...(value.collects !== undefined ? { collects: value.collects as number } : {}),
      ...(value.publishedAt !== undefined ? { publishedAt: value.publishedAt as string } : {}),
    };
  });
}

/**
 * 把登录态读取结果转成现有选题流程使用的快照形状。
 *
 * 不新增第二套快照：`suggestTopics`、证据保存、任务创建和界面都继续读 `CreativeHotSnapshot`。
 * 来源差异用 `sourceKind/sourcePage/adapterVersion` 记录，避免把公开榜和登录态页面混为一谈。
 */
export function hotSignalToCreativeSnapshot(result: HotSignalResult, now = Date.now()): CreativeHotSnapshot {
  const platform = result.platform;
  const source = platform === 'xiaohongshu' ? 'xiaohongshu-topics' : 'douyin-topics';
  const items: CreativeHotItem[] = result.items.map((item, index) => ({
    id: item.id,
    title: item.title,
    url: item.url,
    rank: item.rank ?? index + 1,
    rankKind: item.rank === undefined ? 'list-order' : 'official',
    kind: item.kind ?? 'topic',
    ...(item.coverUrl ? { coverUrl: item.coverUrl } : {}),
    ...(item.heatText !== undefined ? { heatText: item.heatText } : {}),
    metrics: item.heatValue === undefined ? {} : { heat: item.heatValue },
    ...(item.relatedWorks?.length ? { relatedWorks: item.relatedWorks } : {}),
    ...(item.competition ? { competition: item.competition } : {}),
  }));
  return {
    id: '',
    source,
    platform,
    sourceName: result.sourceName,
    sourceUrl: result.sourcePage,
    fetchedAt: result.capturedAt,
    upstreamAt: result.capturedAt,
    expiresAt: Math.min(now, result.capturedAt) + 2 * 60 * 60 * 1000,
    window: '登录态创作中心页面；热度与互动按页面原文，未提供官方排名时按列表顺序记录',
    query: '',
    items,
    sourceKind: 'creator',
    loginState: result.loginState,
    adapterVersion: result.adapterVersion,
  };
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function onlyAllowed(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return assertKeys(value, keys, keys);
}
function assertKeys(value: Record<string, unknown>, allowed: readonly string[], required: readonly string[]): boolean {
  const allowedSet = new Set(allowed);
  return Object.keys(value).every(key => allowedSet.has(key)) && required.every(key => Object.hasOwn(value, key));
}
function isPlatform(value: unknown): value is HotSignalPlatform {
  return value === 'xiaohongshu' || value === 'douyin';
}
function text(value: unknown, max: number, message: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(message);
  return value.trim();
}
function nonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}
function safeUrl(value: string, platform: HotSignalPlatform): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && PLATFORM_HOSTS[platform].includes(url.hostname);
  } catch {
    return false;
  }
}
