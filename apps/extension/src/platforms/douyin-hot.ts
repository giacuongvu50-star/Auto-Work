import { HOT_SIGNAL_VERSION, type HotSignalItem, type HotSignalResult, type HotSignalTask } from "../../../../packages/core/src/research/topics/hot-signal";
import type { CreativeHotCompetition } from "../../../../packages/core/src/providers/creativeHotlists";
import { parseVisibleCount } from "../../../../packages/core/src/collection/accounts/collection";
import { currentDouyinId } from "../content/douyin-identity";
import { hotAdapterVersion, hotSourceName, pageLines, readHotItems } from "./hot-signal-common";

/**
 * 抖音热点读取。
 *
 * 2026-11-09 实机确认：
 * - 热点宝入口是 `https://douhot.douyin.com/square/hotspot?active_tab=hotspot_all`，
 *   页面标题「抖音热点宝 - 抖音热榜广场」；
 * - 页面没有话题 anchor/button，内容是按文本块渲染的；「话题榜」区依次是
 *   话题标题、`热度值：...`、`播放量：...｜视频量：...｜稿均播放量：...`；
 * - `/welcome` 会落到「我的数据」仪表盘，不是热榜，所以后台直接打开 `/square/hotspot`。
 *
 * reader 按文本顺序读取「话题榜」区，不依赖站点 class 名。
 */
export function readDouyinHotspotItems(document: Document): HotSignalItem[] {
  const lines = pageLines(document);
  const joined = lines.join("\n");
  if (!/抖音热点宝|抖音热榜广场/.test(document.title ?? "") && !joined.includes("话题榜")) {
    throw new Error("当前页面不是抖音热点宝的话题榜页");
  }
  // 页面顶部还有「话题榜」页签；真正的区块标题在后面，取最后一次出现。
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i] === "话题榜") { start = i; break; }
  }
  if (start < 0) throw new Error("抖音热榜页没有找到「话题榜」区块");
  const stopHeading = /^(视频总榜|低粉爆款视频榜|高完播率视频榜|高涨粉率视频榜|高点赞率视频榜|搜索榜|我的订阅|榜单聚合|视频榜|热度飙升的话题榜|热度飙升的话题)$/;
  const skipLine = /^(更多话题|更多飙升话题|更多.*|查看全部|展开更多|垂类筛选|时间|订阅|近1小时|近1天|近3天|近7天|\d{1,3})$/;
  const items: HotSignalItem[] = [];
  const seen = new Set<string>();
  let title: string | null = null;
  let heat: string | null = null;
  let competition: CreativeHotCompetition | null = null;
  let pendingHeat = false;

  const push = () => {
    if (!title) return;
    const url = `https://www.douyin.com/search/${encodeURIComponent(title)}`;
    // 话题榜里的真实话题都带热度值；没有热度值的多是区块标题（如“热度飙升的话题榜”）。
    // 页面可能在不同区块重复展示同一话题；协议要求条目 ID 唯一，重复项只保留第一次。
    if (heat && !seen.has(url)) {
      seen.add(url);
      items.push({
        id: url,
        title: title.slice(0, 200),
        url,
        heatText: heat.slice(0, 40),
        ...(competition ? { competition } : {}),
      });
    }
    title = null;
    heat = null;
    competition = null;
    pendingHeat = false;
  };

  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (stopHeading.test(line)) break;
    if (skipLine.test(line)) continue;
    if (/^热度值\s*[:：]/.test(line)) {
      const value = line.replace(/^热度值\s*[:：]\s*/, "").trim();
      if (value) heat = `热度值：${value}`;
      else pendingHeat = true;
      continue;
    }
    if (pendingHeat && /^\d+(?:\.\d+)?[万亿]?$/.test(line)) {
      heat = `热度值：${line}`;
      pendingHeat = false;
      continue;
    }
    if (/^播放量\s*[:：]/.test(line)) {
      // 话题行自带竞争信号：播放量/视频量/稿均播放量，不把视频榜作品硬绑到话题上。
      if (title) competition = parseTopicCompetition(line) ?? competition;
      continue;
    }
    if (/帐号授权协议|用户服务协议|隐私政策|京ICP|举报|联系我们/.test(line)) break;
    if (line.length < 2 || line.length > 80 || /^\d/.test(line)) continue;
    if (title && heat) push();
    else if (title) { heat = null; competition = null; pendingHeat = false; }
    title = line;
  }
  push();
  if (items.length < 3) throw new Error(`抖音热榜话题榜没有读到足够条目（${items.length} 条），可能页面结构已变化`);
  return items;
}

/** `播放量：180.2亿｜视频量：581万｜稿均播放量：3,101` → 竞争信号；缺哪项就不填哪项。 */
function parseTopicCompetition(line: string): CreativeHotCompetition | undefined {
  const fields = line.split(/[｜|]/).map(part => part.trim());
  const read = (label: string): number | undefined => {
    const field = fields.find(part => part.startsWith(label));
    if (!field) return undefined;
    const raw = field.slice(label.length).replace(/^[:：]\s*/, '').trim();
    return parseVisibleCount(raw).value ?? undefined;
  };
  const competition: CreativeHotCompetition = {};
  const views = read('播放量');
  const videos = read('视频量');
  const avgViews = read('稿均播放量');
  if (views !== undefined) competition.views = views;
  if (videos !== undefined) competition.videos = videos;
  if (avgViews !== undefined) competition.avgViews = avgViews;
  return Object.keys(competition).length ? competition : undefined;
}

export function readDouyinHot(document: Document, pageUrl: string, task: HotSignalTask): HotSignalResult {
  const url = new URL(pageUrl);
  if (!["creator.douyin.com", "www.douyin.com", "douyin.com", "douhot.douyin.com"].includes(url.hostname)) throw new Error("请打开抖音创作中心热点页");
  if (task.expectedAccountId) {
    const identity = currentDouyinId();
    if (identity && identity !== task.expectedAccountId) throw new Error("创作中心当前账号与 Gravity 所选账号不一致");
  }
  const douhot = url.hostname === "douhot.douyin.com";
  const items = douhot ? readDouyinHotspotItems(document) : readHotItems(document, "douyin");
  return {
    protocolVersion: HOT_SIGNAL_VERSION,
    requestId: task.requestId,
    platform: "douyin",
    sourcePage: pageUrl,
    sourceName: douhot ? "抖音热点宝 · 话题榜" : hotSourceName("douyin"),
    adapterVersion: douhot ? "douyin-douhot-4" : hotAdapterVersion("douyin"),
    capturedAt: Date.now(),
    loginState: "logged-in",
    items,
  };
}
