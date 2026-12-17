import type { HotSignalItem, HotSignalPlatform } from "../../../../packages/core/src/research/topics/hot-signal";

/**
 * 创作中心热点页的通用只读解析。
 *
 * ⚠️ 目前是**保守骨架**：只认页面上真实存在的链接与文本，不猜排名、不猜热度、不编相关作品。
 * 小红书/抖音热点页的确切 URL 与 DOM 还没有在真实登录态下验证（见 docs/52 §5.2）；
 * 在验证完成前，解析失败会抛错，桌面端自动回退公开榜，而不是返回假数据。
 *
 * 适配器版本：页面结构或抓取口径变化时升版本，旧快照因此可被解释。
 */

const HOT_TEXT = /热点|热榜|热门|灵感|趋势|热词|热搜/;
const LOGIN_TEXT = /扫码登录|验证码登录|登录后查看|请先登录|安全验证|滑动验证|拖动滑块/;
const NAV_TEXT = /^(首页|发布|创作|数据|管理|设置|登录|注册|更多|全部|上一页|下一页|展开|收起|搜索)$/;

const SOURCE_NAMES: Record<HotSignalPlatform, string> = {
  xiaohongshu: "小红书创作中心 · 笔记灵感",
  douyin: "抖音创作中心 · 热点",
};

const ADAPTER_VERSIONS: Record<HotSignalPlatform, string> = {
  xiaohongshu: "xhs-creator-hot-3",
  douyin: "douyin-creator-hot-2",
};

export interface HotEntryLookup {
  /** 同源热点页链接；有值时由后台导航过去。 */
  url?: string;
  /** 没有链接但点到了入口；由后台等页面变化后继续读。 */
  clicked?: boolean;
  /** 当前已经在热点页，直接进入读取。 */
  ready?: boolean;
  /** 登录墙/验证页等需要用户处理的情况。 */
  error?: string;
}

export function hotSourceName(platform: HotSignalPlatform): string {
  return SOURCE_NAMES[platform];
}

export function hotAdapterVersion(platform: HotSignalPlatform): string {
  return ADAPTER_VERSIONS[platform];
}

export function visible(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true") return false;
    const style = element.ownerDocument.defaultView?.getComputedStyle(node);
    if (style && (style.display === "none" || style.visibility === "hidden")) return false;
  }
  return true;
}

function textOf(element: Element): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

function locationHref(document: Document): string {
  return document.location?.href ?? "";
}

/** 按渲染后的文本行读取；真机 Chromium 有 innerText，jsdom 测试可注入 innerText。 */
export function pageLines(document: Document): string[] {
  const body = document.body as (HTMLElement & { innerText?: string }) | null;
  const inner = body?.innerText;
  const raw = typeof inner === "string" && inner.trim() ? inner : body?.textContent ?? "";
  return raw.split(/\r?\n/).map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

export function pageLooksHot(document: Document): boolean {
  // 抖音热点宝是独立站点，整个站点就是热点页；不必再靠标题里的「热点」二字判断。
  if (document.location?.hostname === "douhot.douyin.com") return true;
  // 只看标题/页面标题，不看整页文案：创作中心首页的导航里也常有「灵感」两个字，
  // 用整页正文判断会把首页误当成热点页，进而把推荐笔记当成话题。
  const markers = [...document.querySelectorAll("h1,h2,h3,h4,[role='heading']")].map(textOf).filter(Boolean);
  markers.push(document.title ?? "");
  return markers.some(text => HOT_TEXT.test(text));
}

export function pageLooksLoginRequired(document: Document): boolean {
  return LOGIN_TEXT.test(document.body?.textContent ?? "");
}

function allowedOrigin(url: string, platform: HotSignalPlatform): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
    if (platform === "xiaohongshu") return ["creator.xiaohongshu.com", "www.xiaohongshu.com", "xiaohongshu.com"].includes(parsed.hostname);
    return ["creator.douyin.com", "www.douyin.com", "douyin.com", "douhot.douyin.com"].includes(parsed.hostname);
  } catch {
    return false;
  }
}

function isTopicUrl(url: string, platform: HotSignalPlatform): boolean {
  if (!allowedOrigin(url, platform)) return false;
  try {
    const parsed = new URL(url);
    if (platform === "xiaohongshu") {
      // 只把话题入口当热点；笔记/作品链接留给后续「相关作品」，避免把作品冒充话题。
      return parsed.pathname.startsWith("/search_result") || parsed.pathname.startsWith("/topic/");
    }
    // 抖音同理：/hot/ 与 /topic/ 是热点入口，/video/ 与 /w/ 是作品。
    return parsed.pathname.startsWith("/hot/") || parsed.pathname.startsWith("/topic/") || parsed.pathname.startsWith("/search/");
  } catch {
    return false;
  }
}

/**
 * 在创作中心首页找热点/灵感入口。
 * 优先取真实链接（同源）；没有链接时点最小可见入口，交给后台等页面变化。
 */
export function findHotEntry(document: Document, platform: HotSignalPlatform): HotEntryLookup {
  // 创作中心未登录时会被重定向到登录页；这里先给明确原因，不要去找一个不存在的入口。
  if (pageLooksLoginRequired(document) || /\/login(?:[/?]|$)|redirectReason=401/.test(locationHref(document))) {
    return { error: "需要登录创作中心，请先在浏览器完成登录" };
  }
  // 2026-11-09 实机确认：小红书「笔记灵感」页的 URL 与标题都不含「热点」，
  // 但页面正文有「经典话题」。按路径直接认作热点页，不再去点侧栏入口。
  if (platform === "xiaohongshu" && document.location?.pathname.startsWith("/new/inspiration")) return { ready: true };
  if (platform === "douyin" && document.location?.hostname === "douhot.douyin.com") return { ready: true };
  const anchors = [...document.querySelectorAll("a[href]")].filter(visible);
  for (const anchor of anchors) {
    const label = textOf(anchor);
    if (!HOT_TEXT.test(label) || label.length > 40) continue;
    const href = (anchor as HTMLAnchorElement).href;
    if (allowedOrigin(href, platform)) return { url: href };
  }
  // 首页可能只在文案里出现「灵感」；只有真的能读出足够条目才算已经在热点页。
  try {
    readHotItems(document, platform);
    return { ready: true };
  } catch {
    // 继续找可点击的入口。
  }
  const candidates = [...document.querySelectorAll("button,[role='button'],a,div,span")]
    .filter(visible)
    .filter(element => {
      const label = textOf(element);
      return HOT_TEXT.test(label) && label.length >= 2 && label.length <= 40;
    })
    .sort((a, b) => textOf(a).length - textOf(b).length);
  const target = candidates[0];
  if (target) {
    (target as HTMLElement).click();
    return { clicked: true };
  }
  return {};
}

function titleFor(anchor: Element): string {
  const own = textOf(anchor);
  if (own.length >= 2) return own.slice(0, 120);
  const container = anchor.closest("li,article,[class*='card'],[class*='item'],[class*='topic'],[class*='hot']") ?? anchor.parentElement;
  if (!container) return "";
  const heading = container.querySelector("h1,h2,h3,h4,[class*='title']");
  const headingText = heading ? textOf(heading) : "";
  if (headingText.length >= 2) return headingText.slice(0, 120);
  const image = container.querySelector("img[alt]");
  return (image?.getAttribute("alt") ?? "").trim().slice(0, 120);
}

function parseRank(text: string): number | undefined {
  const explicit = text.match(/第\s*(\d{1,3})\s*(?:名|位)/);
  if (explicit) {
    const rank = Number(explicit[1]);
    if (Number.isInteger(rank) && rank >= 1 && rank <= 1000) return rank;
  }
  const leading = text.match(/^\s*(\d{1,3})\s*[.、]\s*/);
  if (leading) {
    const rank = Number(leading[1]);
    if (Number.isInteger(rank) && rank >= 1 && rank <= 1000) return rank;
  }
  return undefined;
}

function parseHeatText(text: string): string | undefined {
  const match = text.match(/(?:热度|热值|热度值|浏览|观看|曝光)[^\d]{0,4}(\d+(?:\.\d+)?\s*[万亿wW]?)/);
  return match ? match[1].replace(/\s+/g, "") : undefined;
}

/**
 * 读取当前热点页的候选条目。
 * 只接受平台域名下的真实链接；少于 3 条时抛错，让桌面端回退公开榜。
 */
export function readHotItems(document: Document, platform: HotSignalPlatform): HotSignalItem[] {
  if (pageLooksLoginRequired(document) && !pageLooksHot(document)) throw new Error("创作中心需要登录或安全验证，请完成后再读取");
  if (!pageLooksHot(document)) throw new Error("当前页面不是创作中心热点/灵感页，未读取到可核验的热点");
  const anchors = [...document.querySelectorAll("a[href]")].filter(visible);
  const seen = new Set<string>();
  const items: HotSignalItem[] = [];
  for (const anchor of anchors) {
    const url = (anchor as HTMLAnchorElement).href;
    if (!isTopicUrl(url, platform)) continue;
    const title = titleFor(anchor);
    if (title.length < 2 || NAV_TEXT.test(title)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    const container = anchor.closest("li,article,[class*='card'],[class*='item'],[class*='topic'],[class*='hot']") ?? anchor.parentElement ?? anchor;
    const containerText = textOf(container).slice(0, 500);
    const rank = parseRank(containerText) ?? parseRank(title);
    const heatText = parseHeatText(containerText);
    items.push({
      id: url,
      title: title.slice(0, 200),
      url,
      ...(rank !== undefined ? { rank } : {}),
      ...(heatText !== undefined ? { heatText } : {}),
      // 相关作品暂时不猜：没有验证过的 DOM 就不把卡片里的其他链接硬绑到话题上。
    });
    if (items.length >= 100) break;
  }
  if (items.length < 3) {
    // 诊断信息随错误返回，便于在不打开 DevTools 的情况下定位页面结构。
    const headings = [...document.querySelectorAll("h1,h2,h3,h4,[role='heading']")].slice(0, 8).map(textOf).join(" | ").slice(0, 160);
    const links = [...document.querySelectorAll("a[href]")].filter(visible).slice(0, 12)
      .map(anchor => `${textOf(anchor).slice(0, 18)}=>${(anchor as HTMLAnchorElement).href.slice(0, 100)}`).join(" | ").slice(0, 380);
    throw new Error(`热点页没有读到足够的可核验条目（${items.length} 条）；标题=${document.title?.slice(0, 60)}；标题节点=${headings}；链接=${links}`);
  }
  return items;
}
