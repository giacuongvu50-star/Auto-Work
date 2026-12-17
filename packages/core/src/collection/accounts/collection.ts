/** 浏览器采集 MVP：单条已登记作品，仅采集可见累计互动指标。 */
export const COLLECTION_VERSION = "1.0" as const;
export const COLLECTION_MAX_BYTES = 16 * 1024;
/** 本机通信帧上限；视频分块的 base64 JSON 需要超过采集批次的 16 KiB 上限。 */
export const COLLECTION_FRAME_MAX_BYTES = 128 * 1024;

/**
 * 通信宿主的名字。**四个地方必须是同一个串**:扩展的 `connectNative()` 参数、
 * 宿主 manifest 的 `name`、Windows 注册表键名、macOS 的 manifest 文件名。
 */
export const COLLECTION_HOST_NAME = "com.gravity.collector";

/**
 * 扩展在浏览器里显示的名字。
 *
 * 桌面端靠它在 Chrome / Edge 的用户目录里**认出哪个扩展 ID 是 Gravity 插件**
 * (`apps/desktop/src/main/collection/nativeHost.ts`),因为宿主注册必须写死扩展 ID,
 * 而 ID 在「加载已解压的扩展」时是每台机器各不相同的。
 *
 * ⚠️ 改了插件的显示名就会让探测失效,而失效的表现是「一键注册说找不到插件」——
 * `apps/extension/manifest.test.ts` 盯着这一致性,改名会当场红。
 */
export const COLLECTION_EXTENSION_NAME = "Gravity 发布与数据采集";
export const COLLECTION_KEYS = ["likes", "favorites", "comments"] as const;
export type CollectionMetric = (typeof COLLECTION_KEYS)[number];
export type CollectionSamples = Record<CollectionMetric, MetricSample> & { views?: MetricSample };

/**
 * 有采集能力的渠道。
 *
 * 加渠道时要同时补三处:`COLLECTION_ADAPTER_VERSIONS`(版本号)、
 * `PLATFORM_ID_PATTERNS`(该渠道的 id 长什么样),以及扩展侧对应的内容脚本。
 *
 * ⚠️ `Channel`(`types.ts`,已含四渠道)到本类型是**窄化**的 —— 扩这里**不会**引发全仓
 * 编译错误,漏改点是静默失败的。真正会报错提醒的只有几张 Record 表本身,扩展侧的分发、
 * 桌面端的 IPC、服务端的仓库层都要手查(清单见 `docs/38-…-collection.md` §5)。
 */
export type CollectablePlatform = "xiaohongshu" | "zhihu" | "douyin" | "bilibili";

/**
 * 各渠道的采集适配器版本。**抓取行为变了就升后缀数字** —— 服务端用它拒绝过旧的扩展:
 * 老扩展按旧 DOM 抓出来的数字可能是错的,静默入库比报错危险得多。
 */
export const COLLECTION_ADAPTER_VERSIONS: Record<CollectablePlatform, string> = {
  xiaohongshu: "xhs-visible-2",
  zhihu: "zhihu-visible-2",
  douyin: "douyin-visible-4",
  bilibili: "bilibili-visible-3",
};

/** xhs 的 note / 账号 id 同形(24 位 hex),所以下面两条是同一个 */
const XHS_ID = /^[a-f0-9]{24}$/;

/**
 * 各渠道「平台标识」的格式,**按「账号 id / 内容 id」分开**。
 *
 * **必须按渠道分,不能共用一套**:xhs 的 note/账号 id 是 24 位 hex,而**知乎的问题/回答
 * id 是纯数字、用户 id 是自定义字符串** —— 拿 hex 规则去校验知乎,整批会被拒在门口,
 * 而且是「采集到了却存不进去」这种最难查的失败。
 *
 * **为什么还要按字段分**(2026-09-22 拆开):一条正则同时管账号和内容,只在两者同形时成立。
 * B站是 `BV1xx411c7mD`(带字母)对 `mid`(纯数字),合并就得写 `^(BV…|\d+)$` —— 宽到没有意义。
 * 拆开还有个副作用是好的:**新增渠道时类型会强制两个字段都填**,不会像以前那样填一条就算数。
 * 顺带把知乎的内容 id 从「字母数字下划线」收紧成纯数字 —— 它的解析器本来就只产出数字。
 */
export const PLATFORM_ID_PATTERNS: Record<
  CollectablePlatform,
  { account: RegExp; content: RegExp }
> = {
  xiaohongshu: { account: XHS_ID, content: XHS_ID },
  zhihu: { account: /^[a-zA-Z0-9_-]{1,64}$/, content: /^\d{1,20}$/ },
  // sec_uid 是 `MS4wLjABAAAA…` 形态;aweme_id 是长数字串。**位数给的是区间不是定值** ——
  // 本仓库没在真实抖音页面上验过确切位数,而这里判错是「整批被拒在门口」这种难查的失败,
  // 所以取有界区间(沿知乎 `\d{1,20}` 的取舍),既拦住注入又不赌具体长度。
  douyin: { account: /^[A-Za-z0-9_-]{10,100}$/, content: /^\d{18,20}$/ },
  // BV 号的字母表是 Base58 剔除 `0 O I l` 四个易混字符
  bilibili: { account: /^\d{1,20}$/, content: /^BV[1-9A-HJ-NP-Za-km-z]{10}$/ },
};
export interface MetricSample {
  value: number | null;
  rawText: string | null;
  precision: "exact" | "approximate" | "missing";
  missingReason: "not_visible" | "unrecognized" | null;
}
export interface CollectionTask {
  accountName?: string;
  protocolVersion: typeof COLLECTION_VERSION;
  taskId: string;
  profileId: string;
  accountId: string;
  publishRecordId: string;
  platform: CollectablePlatform;
  expectedAccountId: string;
  noteId: string;
  url: string;
  /** 用于找不到卡片时提示搜索；作品身份仍只由 noteId 和账号确定。 */
  title?: string;
}
export interface CollectionBatch {
  /** 经账号与作品 ID 核对的可见标题；缺失时不清空原记录。 */
  title?: string;
  protocolVersion: typeof COLLECTION_VERSION;
  taskId: string;
  batchId: "1";
  profileId: string;
  accountId: string;
  publishRecordId: string;
  platform: CollectablePlatform;
  sourceAccountId: string;
  loggedAccountId: string;
  noteId: string;
  capturedAt: number;
  /** 该渠道的采集适配器版本(见 COLLECTION_ADAPTER_VERSIONS) */
  adapterVersion: string;
  scope: "lifetime";
  metrics: CollectionSamples;
}
export interface CollectionReceipt {
  taskId: string;
  batchId: "1";
  metricEntryId: string;
  duplicate: boolean;
  completeness: "complete" | "partial";
}
export interface CollectionProvenance {
  taskId: string;
  batchId: "1";
  accountId: string;
  sourceAccountId: string;
  noteId: string;
  /** 该渠道的采集适配器版本(见 COLLECTION_ADAPTER_VERSIONS) */
  adapterVersion: string;
  scope: "lifetime";
  source: "visible_page";
  completeness: "complete" | "partial";
  metrics: CollectionSamples;
  digest: string;
}

/** 保留原文；约数不伪装成精确值；不猜测文本中的数字。 */
export function parseVisibleCount(rawText: string | null): MetricSample {
  if (rawText === null) return { value: null, rawText, precision: "missing", missingReason: "not_visible" };
  const raw = rawText.trim();
  const m = raw.match(/^(\d+(?:,\d{3})*|\d+)(\.\d+)?\s*(万|亿|[kKwW])?$/);
  if (m) {
    const multiplier = m[3] === "亿" ? 1e8 : /^(万|[wW])$/.test(m[3] ?? "") ? 1e4 : m[3] ? 1e3 : 1;
    // 浮点乘法会把 16.6亿 算成 1660000000.0000002；页面展示量本来就是整数近似，四舍五入后再判断安全整数。
    const value = Math.round(Number((m[1] + (m[2] ?? "")).replaceAll(",", "")) * multiplier);
    if (Number.isSafeInteger(value) && value >= 0) {
      return { value, rawText, precision: m[3] ? "approximate" : "exact", missingReason: null };
    }
  }
  return { value: null, rawText, precision: "missing", missingReason: "unrecognized" };
}

export function xhsId(url: string | null, kind: "account" | "note"): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "www.xiaohongshu.com" || u.port || u.username || u.password) return null;
    const re = kind === "account" ? /^\/user\/profile\/([a-f0-9]{24})\/?$/i : /^\/(?:explore|discovery\/item)\/([a-f0-9]{24})\/?$/i;
    return u.pathname.match(re)?.[1].toLowerCase() ?? null;
  } catch { return null; }
}

/**
 * 从知乎 URL 里取出平台 id(2026-09-21,知乎接入)。
 *
 * 与 `xhsId` 的两处差别:
 * 1. **hostname 不止一个** —— 回答 / 想法 / 个人页在 `www.zhihu.com`,专栏文章在
 *    `zhuanlan.zhihu.com`。只认一个域名会把文章全部判成「不在目标页」;
 * 2. **id 形态按类型分** —— 内容 id 是**纯数字**,而用户 id(slug)是自定义字符串,
 *    两种规则不能混用。
 *
 * 严格性与 `xhsId` 同款:protocol / port / 用户名密码都要干净 —— 否则
 * `https://www.zhihu.com.evil.test/question/1/answer/2` 这类链接会被当成合法内容页,
 * 而采集的数据恰恰来自那个页面。
 */
export function zhihuId(
  url: string | null,
  kind: "account" | "answer" | "article" | "pin",
): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.port || u.username || u.password) return null;

    if (kind === "account") {
      if (u.hostname !== "www.zhihu.com") return null;
      return u.pathname.match(/^\/people\/([a-zA-Z0-9_-]{1,64})\/?$/)?.[1] ?? null;
    }
    if (kind === "article") {
      if (u.hostname !== "zhuanlan.zhihu.com") return null;
      return u.pathname.match(/^\/p\/(\d{1,20})\/?$/)?.[1] ?? null;
    }
    if (u.hostname !== "www.zhihu.com") return null;
    if (kind === "pin") {
      return u.pathname.match(/^\/pin\/(\d{1,20})\/?$/)?.[1] ?? null;
    }
    // answer:路径是 /question/<问题id>/answer/<回答id> —— 要的是**回答** id,不是问题 id
    return u.pathname.match(/^\/question\/\d{1,20}\/answer\/(\d{1,20})\/?$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * 抖音作品 id 的形态。**与 `PLATFORM_ID_PATTERNS.douyin.content` 是同一套规则,必须同步** ——
 * 两边漂移的后果是「解析得出来但校验不通过」,即采到了却存不进去。位数说明见那边。
 */
const DOUYIN_AWEME = /^\d{18,20}$/;

/**
 * 从抖音 URL 里取出平台 id(2026-09-22,抖音接入)。
 *
 * 与 `zhihuId` 同款严格:protocol / port / 用户名密码都要干净 —— 否则
 * `https://www.douyin.com.evil.test/video/123` 这类链接会被当成合法内容页,
 * 而采集的数据恰恰来自那个页面。
 *
 * **两种作品形态**(只认一种会让用户「明明打开了作品页却说不在目标页」):
 * 1. 详情页 `/video/<id>`(或图文 `/note/<id>`);
 * 2. **弹窗** `/user/<sec_uid>?modal_id=<id>` —— 从个人主页点开作品时,抖音**不改路径**,
 *    只挂一个 query。这是最自然的操作路径,不是边角情况。
 *
 * 不认短链 `v.douyin.com` —— 展开要发网络请求,而采集链路的纪律是只读当前页、不发额外请求
 * (`CollectionProvenance.source = "visible_page"` 的语义就靠这个撑着)。调用方见到短链
 * 应当**明确报错让用户换完整链接**,而不是静默降级。
 */
export function douyinId(url: string | null, kind: "account" | "video"): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "www.douyin.com" || u.port || u.username || u.password) return null;

    // 个人主页形态。弹窗形态的作品 id 也挂在这个路径的 query 上,所以先解出来备用
    const secUid = u.pathname.match(/^\/user\/([A-Za-z0-9_-]{10,100})\/?$/)?.[1] ?? null;
    if (kind === "account") return secUid;

    const pathMatch = u.pathname.match(/^\/(?:video|note)\/(\d{18,20})\/?$/)?.[1];
    if (pathMatch) return pathMatch;
    // 弹窗形态:路径仍是个人主页,作品 id 在 query 上。不是个人主页就没什么可解的了
    if (!secUid) return null;
    const modalId = u.searchParams.get("modal_id");
    return modalId && DOUYIN_AWEME.test(modalId) ? modalId : null;
  } catch {
    return null;
  }
}

/**
 * 从 B站 URL 里取出平台 id(2026-09-22,B站接入)。
 *
 * **两个域名分开判**:个人空间在 `space.bilibili.com`,视频在 `www.bilibili.com`。
 * 判错域名 = 拿空间页当视频页读,采回来的数字毫无意义。
 *
 * **只认 BV 号,不认 av 号**:av 与 BV 是同一视频的两种表示,要支持就得在采集链路里内嵌
 * 一个 av→BV 换算算法 —— 那是**计算**不是**解析**,把易错算法放进安全边界不划算。
 * B站现在分享出来的链接都是 BV,遇到 av 链接明确报错让用户换即可。
 *
 * 同样不认短链 `b23.tv`(理由同 `douyinId`),也不认 `/bangumi/play/` —— 那是 PGC 番剧,
 * 不是用户自己的作品。
 */
export function bilibiliId(url: string | null, kind: "account" | "video"): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.port || u.username || u.password) return null;

    if (kind === "account") {
      if (u.hostname !== "space.bilibili.com") return null;
      return u.pathname.match(/^\/(\d{1,20})\/?$/)?.[1] ?? null;
    }
    if (u.hostname !== "www.bilibili.com") return null;
    // 分 P 的参数在 query 上(?p=2),不影响视频 id;`\/?$` 吃掉结尾斜杠
    return u.pathname.match(/^\/video\/(BV[1-9A-HJ-NP-Za-km-z]{10})\/?$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * 各渠道「怎么从链接里取平台 id」的统一入口。
 *
 * **放协议层而不是各端各写一份**:服务端(采集入库时核对身份与作品)和桌面端(判断用户登记的
 * 链接合不合法)都要用。原先这张表只存在于桌面端,服务端就自己写死了 `xhsId` —— 结果是
 * 新渠道的批次在客户端全对、一到服务端就被 409 拒掉。每加一个渠道要改 N 处,漏的那处
 * 还恰恰是最难查的。**Record 类型保证加渠道时这里必须补键。**
 *
 * 与扩展侧 `TAB_RULES`(`extension/src/background/readNote.ts`)的区别:那边管
 * 「找到 / 打开哪个标签页」。两边都按渠道分,但判据不同,所以故意不合并成一个。
 */
export const ID_PARSERS: Record<
  CollectablePlatform,
  {
    /** 个人主页链接 → 平台账号 id */
    account: (url: string | null) => string | null;
    /** 作品链接 → 平台内容 id */
    content: (url: string | null) => string | null;
  }
> = {
  xiaohongshu: {
    account: (url) => xhsId(url, "account"),
    content: (url) => xhsId(url, "note"),
  },
  zhihu: {
    account: (url) => zhihuId(url, "account"),
    // 三种形态逐个试:用户登记作品时不知道(也不需要知道)它是回答还是文章
    content: (url) => zhihuId(url, "answer") ?? zhihuId(url, "article") ?? zhihuId(url, "pin"),
  },
  douyin: {
    account: (url) => douyinId(url, "account"),
    // 视频与图文是同一 id 空间,弹窗形态(个人主页 + `?modal_id=`)也在这里解出来
    content: (url) => douyinId(url, "video"),
  },
  bilibili: {
    account: (url) => bilibiliId(url, "account"),
    content: (url) => bilibiliId(url, "video"),
  },
};

/** 某个渠道的解析器;渠道不支持时返回 undefined(调用方给「暂不支持」而不是崩) */
export function idParserFor(
  channel: string,
): (typeof ID_PARSERS)[CollectablePlatform] | undefined {
  return ID_PARSERS[channel as CollectablePlatform];
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function onlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k));
}

/** 严格白名单，禁止将网页对象、Cookie 或任意附加字段透传入库。 */
export function validateCollectionBatch(input: unknown): CollectionBatch {
  const keys = ["protocolVersion", "taskId", "batchId", "profileId", "accountId", "publishRecordId", "platform", "sourceAccountId", "loggedAccountId", "noteId", "capturedAt", "adapterVersion", "scope", "metrics"];
  if (object(input) && Object.hasOwn(input, "title")) keys.push("title");
  if (!object(input) || !onlyKeys(input, keys)) throw new Error("采集字段不合法");
  for (const k of ["taskId", "profileId", "accountId", "publishRecordId"]) {
    if (typeof input[k] !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(input[k])) throw new Error("采集标识不合法");
  }
  if (Object.hasOwn(input, "title") && (typeof input.title !== "string" || !input.title.trim() || input.title.length > 200 || input.title !== input.title.trim())) throw new Error("作品标题无效");
  // 先确定渠道,后面的校验都要按渠道走(不同平台的 id 规则与适配器版本都不一样)。
  // 白名单**由 PLATFORM_ID_PATTERNS 派生,不另写一份** —— 两处各写一份的话,加渠道时改了
  // 这张表忘了那张,表现就是「扩展采到了、服务端一律 400」这种最难查的失败。
  // `Object.hasOwn` 只看自有属性,挡得住 `__proto__` / `constructor` 这类原型链上的键。
  const platform = input.platform;
  if (typeof platform !== "string" || !Object.hasOwn(PLATFORM_ID_PATTERNS, platform)) {
    throw new Error("采集渠道不支持");
  }
  const channel = platform as CollectablePlatform;
  const patterns = PLATFORM_ID_PATTERNS[channel];
  for (const k of ["sourceAccountId", "loggedAccountId"] as const) {
    if (typeof input[k] !== "string" || !patterns.account.test(input[k])) throw new Error("平台账号标识不合法");
  }
  if (typeof input.noteId !== "string" || !patterns.content.test(input.noteId)) throw new Error("平台内容标识不合法");
  if (input.protocolVersion !== COLLECTION_VERSION || input.batchId !== "1" || input.adapterVersion !== COLLECTION_ADAPTER_VERSIONS[channel] || input.scope !== "lifetime") throw new Error("采集协议或能力不兼容");
  if (!Number.isSafeInteger(input.capturedAt) || (input.capturedAt as number) <= 0 || (input.capturedAt as number) > Date.now() + 60_000) throw new Error("采集时间不合法");
  const metricKeys = object(input.metrics) && Object.hasOwn(input.metrics, 'views') ? [...COLLECTION_KEYS, 'views'] : COLLECTION_KEYS;
  if (!object(input.metrics) || !onlyKeys(input.metrics, metricKeys)) throw new Error("指标字段不合法");
  let available = 0;
  for (const k of metricKeys) {
    const sample = input.metrics[k];
    if (!object(sample) || !onlyKeys(sample, ["value", "rawText", "precision", "missingReason"])) throw new Error("指标格式不合法");
    if (sample.rawText !== null && (typeof sample.rawText !== "string" || sample.rawText.length > 64)) throw new Error("指标原文过长或不合法");
    const parsed = parseVisibleCount(sample.rawText as string | null);
    if (parsed.value !== sample.value || parsed.precision !== sample.precision || parsed.missingReason !== sample.missingReason) throw new Error("指标数值与原文不一致");
    if (parsed.value !== null) available++;
  }
  if (!available) throw new Error("页面未提供任何可识别指标，请检查页面或适配器");
  return input as unknown as CollectionBatch;
}

export function collectionCanonical(batch: CollectionBatch): string {
  // 与输入 JSON 键顺序无关；摘要仅覆盖白名单数据。
  return JSON.stringify([
    batch.protocolVersion, batch.taskId, batch.batchId, batch.profileId, batch.accountId,
    batch.publishRecordId, batch.platform, batch.sourceAccountId, batch.loggedAccountId,
    batch.noteId, batch.capturedAt, batch.adapterVersion, batch.scope,
    ...(batch.title === undefined ? [] : [{ title: batch.title }]),
    [...COLLECTION_KEYS, ...(batch.metrics.views ? ['views' as const] : [])].map((k) => {
      const m = batch.metrics[k]!;
      return [k, m.value, m.rawText, m.precision, m.missingReason];
    }),
  ]);
}
