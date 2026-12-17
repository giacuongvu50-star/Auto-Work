import { HOT_SIGNAL_VERSION, type HotSignalItem, type HotSignalResult, type HotSignalTask } from "../../../../packages/core/src/research/topics/hot-signal";
import type { CreativeHotCompetition, CreativeHotRelatedWork } from "../../../../packages/core/src/providers/creativeHotlists";
import { parseVisibleCount } from "../../../../packages/core/src/collection/accounts/collection";
import { currentCreatorId } from "../content/creator-identity";
import { hotAdapterVersion, hotSourceName, pageLines } from "./hot-signal-common";

/**
 * 小红书创作中心「笔记灵感」页读取。
 *
 * 2026-11-09 实机确认：
 * - 页面 URL 是 `https://creator.xiaohongshu.com/new/inspiration`；
 * - 页面正文标题是「经典话题」，不是「热点」；
 * - 每个话题卡片依次是：话题标题、`N万人参与 · M亿次浏览`、若干示例笔记（点赞数 + 标题）。
 *
 * reader 按**文本顺序**解析，不依赖站点 class 名：只要这三类行还在，改版后仍有机会读到。
 * 只承认页面上真实出现的标题、参与/浏览数与点赞数；解析不出足够话题就抛错，让桌面回退公开榜。
 */
export function readXhsInspirationItems(document: Document): HotSignalItem[] {
  const lines = pageLines(document);
  const joined = lines.join("\n");
  if (!joined.includes("经典话题") && !joined.includes("笔记灵感")) throw new Error("当前页面不是小红书创作中心的笔记灵感页");
  const participation = /^(\d+(?:\.\d+)?万?)人参与\s*·\s*(\d+(?:\.\d+)?[万亿]?)次浏览$/;
  const countLine = /^\d+(?:\.\d+)?[万亿]?$/;
  const ignoredTitle = /^(美食|美妆|时尚|出行|知识|兴趣爱好|经典话题|笔记灵感|发布笔记|首页|笔记管理|数据看板|活动中心|创作学院|创作百科)$/;
  const indices = lines.map((line, index) => participation.test(line) ? index : -1).filter(index => index >= 0);
  const items: HotSignalItem[] = [];
  const seen = new Set<string>();

  for (let n = 0; n < indices.length; n++) {
    const index = indices[n];
    const title = (lines[index - 1] ?? "").trim();
    if (title.length < 2 || title.length > 80 || ignoredTitle.test(title)) continue;
    const next = indices[n + 1] ?? lines.length;
    const competition = parseParticipation(lines[index]);
    const relatedWorks: CreativeHotRelatedWork[] = [];
    for (let cursor = index + 1; cursor < next - 1; cursor++) {
      const likeText = lines[cursor];
      const noteTitle = lines[cursor + 1];
      if (!countLine.test(likeText) || !noteTitle || noteTitle.length < 2 || participation.test(noteTitle)) continue;
      if (/^(获赞|播放量|查看全部)$/.test(noteTitle)) continue;
      const likes = parseVisibleCount(likeText);
      relatedWorks.push({
        url: searchUrl(noteTitle),
        title: noteTitle.slice(0, 200),
        ...(likes.value !== null ? { likes: likes.value } : {}),
      });
      cursor++;
    }
    const url = searchUrl(title);
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({
      id: url,
      title: title.slice(0, 200),
      url,
      heatText: lines[index],
      ...(relatedWorks.length ? { relatedWorks } : {}),
      ...(competition ? { competition } : {}),
    });
    if (items.length >= 100) break;
  }
  if (items.length < 3) throw new Error("笔记灵感页没有读到足够的可核验话题，可能页面结构已变化");
  return items;
}

/** `36.1万人参与 · 16.6亿次浏览` → 竞争信号；解析不出来就不填，不猜。 */
function parseParticipation(line: string): CreativeHotCompetition | undefined {
  const match = /^(\d+(?:\.\d+)?万?)人参与\s*·\s*(\d+(?:\.\d+)?[万亿]?)次浏览$/.exec(line);
  if (!match) return undefined;
  const participants = parseVisibleCount(match[1]).value;
  const views = parseVisibleCount(match[2]).value;
  const competition: CreativeHotCompetition = {};
  if (participants !== null) competition.participants = participants;
  if (views !== null) competition.views = views;
  return Object.keys(competition).length ? competition : undefined;
}

/** 用话题标题构造站内搜索链接；这是页面上真实可打开的目标，不伪造作品链接。 */
function searchUrl(title: string): string {
  return `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(title)}&type=51`;
}

export function readXiaohongshuHot(document: Document, pageUrl: string, task: HotSignalTask): HotSignalResult {
  const url = new URL(pageUrl);
  if (!["creator.xiaohongshu.com", "www.xiaohongshu.com"].includes(url.hostname)) throw new Error("请打开小红书创作中心热点页");
  if (task.expectedAccountId && url.origin === "https://creator.xiaohongshu.com") {
    const identity = currentCreatorId();
    if (!identity) throw new Error("未读取到当前登录账号的身份，请确认浏览器已登录小红书创作中心");
    if (identity !== task.expectedAccountId) throw new Error("创作中心当前账号与 Gravity 所选账号不一致");
  }
  const items = readXhsInspirationItems(document);
  return {
    protocolVersion: HOT_SIGNAL_VERSION,
    requestId: task.requestId,
    platform: "xiaohongshu",
    sourcePage: pageUrl,
    sourceName: hotSourceName("xiaohongshu"),
    adapterVersion: hotAdapterVersion("xiaohongshu"),
    capturedAt: Date.now(),
    loginState: "logged-in",
    items,
  };
}
