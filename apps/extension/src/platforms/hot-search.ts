import {
  douyinId,
  parseVisibleCount,
  xhsId,
  type HotSignalItem,
  type HotSignalResult,
  type HotSignalTask,
  HOT_SIGNAL_VERSION,
} from "../../../../packages/core/src/index";
import { hotSearchUrl } from "../../../../packages/core/src/research/topics/hot-signal";

/**
 * 登录墙/风控文案。2026-11-09 实机：创作中心已登录时，公开搜索页仍可能显示
 * 「电脑设备登录超限，请重新登录」——这种页面没有作品卡片，必须先明确报登录问题，
 * 否则会被当成「搜索无结果」静默关掉标签页，用户不知道要做什么。
 */
const LOGIN_TEXT = /扫码登录|请先登录|请登录|重新登录|登录超限|登录已过期|登录已失效|设备登录|未登录|登录后查看|安全验证|拖动滑块|验证码/;

function visible(element: Element): boolean {
  return element.getClientRects().length > 0;
}

function https(value: string | null | undefined): string | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return;
    return url.href;
  } catch {
    return;
  }
}

function cardOf(anchor: HTMLAnchorElement): HTMLElement | null {
  let node: HTMLElement | null = anchor;
  for (let depth = 0; depth < 5 && node; depth++, node = node.parentElement) {
    if (node.querySelector("img[src], img[data-src]")) return node;
  }
  return anchor.parentElement;
}

function titleOf(anchor: HTMLAnchorElement, card: HTMLElement | null): string {
  const fromAnchor = (anchor.getAttribute("title") ?? anchor.textContent ?? "").replace(/\s+/g, " ").trim();
  if (fromAnchor.length >= 2 && fromAnchor.length <= 120) return fromAnchor;
  const image = card?.querySelector<HTMLImageElement>("img[alt]");
  const fromAlt = (image?.getAttribute("alt") ?? "").trim();
  if (fromAlt.length >= 2) return fromAlt.slice(0, 120);
  const lines = (card?.innerText ?? "").split("\n").map(line => line.trim()).filter(Boolean);
  return (lines.find(line => line.length >= 2 && line.length <= 80 && !/赞|收藏|评论|粉丝|关注|作者/.test(line)) ?? "").slice(0, 120);
}

function coverOf(card: HTMLElement | null): string | undefined {
  const image = card?.querySelector<HTMLImageElement>("img[src], img[data-src]");
  return https(image?.getAttribute("src") ?? image?.getAttribute("data-src"));
}

function likeOf(card: HTMLElement | null): number | undefined {
  const text = card?.innerText ?? "";
  const match = text.match(/([\d,.]+(?:\.\d+)?\s*(?:万|亿|[kKwW])?)\s*(?:赞|点赞)/);
  return match ? parseVisibleCount(match[1] ?? null).value ?? undefined : undefined;
}

/**
 * 抖音搜索结果不是 `<a href="/video/…">`，而是瀑布流卡片：
 * `div#waterfall_item_<awemeId>` → `.search-result-card` → 封面 img + 文本。
 * 2026-11-10 实机确认（登录态）；只看真实存在的卡片，不从导航链接猜作品。
 */
function douyinWaterfallItems(doc: Document): Array<Omit<HotSignalItem, "rank">> {
  const cards = [...doc.querySelectorAll<HTMLElement>('[id^="waterfall_item_"]')].filter(visible);
  const items: Array<Omit<HotSignalItem, "rank">> = [];
  for (const card of cards) {
    const id = card.id.slice("waterfall_item_".length);
    if (!/^\d{15,20}$/.test(id)) continue;
    const text = cardText(card);
    const title = douyinCardTitle(text);
    if (!title) continue;
    const image = card.querySelector<HTMLImageElement>("img[src]");
    const background = /background-image:\s*url\(["']?(https:[^"')]+)/i.exec(
      card.querySelector<HTMLElement>('[style*="background-image"]')?.getAttribute("style") ?? "",
    )?.[1];
    const coverUrl = https(image?.getAttribute("src")) ?? https(background);
    items.push({
      id,
      title,
      // 图文作品也会由 /video/<id> 跳到 /note/<id>（2026-11-10 实机确认）。
      url: `https://www.douyin.com/video/${id}`,
      kind: text.split("\n").map(line => line.trim()).includes("图文") ? "note" : "video",
      ...(coverUrl ? { coverUrl } : {}),
    });
  }
  return items;
}

/** 真实 DOM 的 innerText 带换行；jsdom/fixture 下退回逐块拼接，避免测试与实机读法分叉。 */
function cardText(card: HTMLElement): string {
  const value = card.innerText;
  if (typeof value === "string" && value.includes("\n")) return value.trim();
  return [...card.querySelectorAll("*")]
    .filter(element => element.children.length === 0)
    .map(element => (element.textContent ?? "").trim())
    .filter(Boolean)
    .join("\n");
}

/**
 * 抖音卡片的可见文本依次是：徽标/时长、点赞/图片数、标题、作者、日期。
 * 哈希类名不可依赖，按行过滤；标题取第一条既不是徽标也不是作者/日期的文本。
 */
function douyinCardTitle(text: string): string {
  const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
  const line = lines.find(candidate =>
    candidate.length >= 2
    && !/^(图文|广告|直播|用户|商品|相关搜索|\d{1,2}:\d{2}|\d+(?:\.\d+)?\s*[万wW]?)$/.test(candidate)
    && !candidate.startsWith("@")
    && !candidate.startsWith("·"),
  );
  return (line ?? "").slice(0, 120);
}

/** 读平台搜索结果。只接受真实存在的作品链接与封面；找不到就报错，不用空列表冒充成功。 */
export function readHotSearch(doc: Document, pageUrl: string, task: HotSignalTask): HotSignalResult {
  if (!task.query) throw new Error("缺少热点搜索词");
  if (LOGIN_TEXT.test(doc.body.textContent ?? "")) throw new Error("搜索页要求登录或验证，请在浏览器完成后再重试");
  const url = new URL(pageUrl);
  const platform = task.platform;
  const anchors = [...doc.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(visible);
  const items: HotSignalItem[] = [];
  const seen = new Set<string>();
  // 抖音优先读瀑布流卡片；XHS（以及部分抖音改版）仍走作品链接。
  if (platform === "douyin") for (const item of douyinWaterfallItems(doc)) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    items.push({ ...item, rank: items.length + 1 });
  }
  for (const anchor of anchors) {
    const href = https(anchor.href);
    if (!href) continue;
    const noteId = platform === "xiaohongshu" ? xhsId(href, "note") ?? /\/search_result\/([a-f0-9]{24})/i.exec(new URL(href).pathname)?.[1] : null;
    const videoId = platform === "douyin" ? douyinId(href, "video") : null;
    const id = noteId ?? videoId;
    if (!id || seen.has(id)) continue;
    const card = cardOf(anchor);
    const title = titleOf(anchor, card);
    if (!title) continue;
    const coverUrl = coverOf(card);
    const likes = likeOf(card);
    seen.add(id);
    items.push({
      id,
      title,
      url: href,
      rank: items.length + 1,
      kind: platform === "douyin" ? "video" : (card?.querySelector("video, [class*='play']") ? "video" : "note"),
      ...(coverUrl ? { coverUrl } : {}),
      ...(likes !== undefined ? { heatText: `${likes} 赞` } : {}),
    });
  }
  const expectedPath = platform === "xiaohongshu" ? "/search_result" : "/search/";
  if (!url.pathname.startsWith(expectedPath)) throw new Error("当前页面不是平台搜索结果页");
  if (!items.length) throw new Error(`搜索结果页没有读到可核验的作品（链接 ${anchors.length} 个，图片 ${doc.querySelectorAll("img").length} 个）`);
  return {
    protocolVersion: HOT_SIGNAL_VERSION,
    requestId: task.requestId,
    platform,
    sourcePage: url.href,
    sourceName: `${platform === "xiaohongshu" ? "小红书" : "抖音"}搜索 · ${task.query.slice(0, 40)}`,
    adapterVersion: platform === "xiaohongshu" ? "xhs-search-1" : "douyin-search-2",
    capturedAt: Date.now(),
    loginState: "unknown",
    items: items.slice(0, 20),
  };
}

export function readHotSearchUrl(task: HotSignalTask): string {
  if (!task.query) throw new Error("缺少热点搜索词");
  return hotSearchUrl(task.platform, task.query);
}
