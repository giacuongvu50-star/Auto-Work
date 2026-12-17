import { parseVisibleCount, type CollectionBatch } from "../../../../packages/core/src/collection/accounts/collection";

export interface DouyinWorkDescriptor { text: string; publishedAt: string }

const compact = (value: string) => value.replace(/[\s\u200b-\u200d\ufeff]+/g, "");

/** 公开作品页只负责给出作品本身的文案和发布时间，不从相邻视频取值。 */
export function douyinWorkDescriptor(doc: Document, noteId: string): DouyinWorkDescriptor | null {
  const infos = [...doc.querySelectorAll<HTMLElement>("[data-e2e='detail-video-info'][data-e2e-aweme-id]")]
    .filter(element => element.getAttribute("data-e2e-aweme-id") === noteId && element.getClientRects().length > 0);
  if (infos.length !== 1) return null;
  const text = infos[0]!.querySelector("h1")?.textContent?.trim() ?? "";
  const date = infos[0]!.textContent?.match(/发布时间：\s*(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{2}:\d{2})/);
  if (!text || !date) return null;
  return { text: compact(text), publishedAt: `${date[1]}年${date[2]!.padStart(2, "0")}月${date[3]!.padStart(2, "0")}日 ${date[4]}` };
}

/** 管理页仅在完整文案、发布时间和已发布状态共同锁定唯一卡片时提供精确值。 */
export function douyinCreatorMetrics(doc: Document, work: DouyinWorkDescriptor): CollectionBatch["metrics"] | null {
  const titles = [...doc.querySelectorAll<HTMLElement>("[class*='info-title-text-']")]
    .filter(element => compact(element.textContent ?? "") === work.text);
  const cards = titles.flatMap(title => {
    let parent = title.parentElement;
    for (let depth = 0; parent && parent !== doc.body && depth < 8; depth++, parent = parent.parentElement) {
      if (!parent.className || typeof parent.className !== "string" || !parent.className.includes("video-card-")) continue;
      return [parent];
    }
    return [];
  }).filter(card => {
    // 后台临时标签可能没有可见矩形；只依赖唯一作品卡片及其精确文本。
    const leaves = [...card.querySelectorAll("*")].filter(element => !element.children.length);
    return leaves.some(element => element.textContent?.trim() === work.publishedAt)
      && leaves.some(element => element.textContent?.trim() === "已发布");
  });
  if (cards.length !== 1) return null;

  const read = (label: string) => {
    const rows = [...cards[0]!.querySelectorAll<HTMLElement>("[class*='metric-item-']")]
      .filter(row => row.querySelector(":scope > [class*='metric-label-']")?.textContent?.trim() === label);
    if (rows.length !== 1) return parseVisibleCount(null);
    return parseVisibleCount(rows[0]!.querySelector(":scope > [class*='metric-value-']")?.textContent ?? null);
  };
  const metrics = { likes: read("点赞"), comments: read("评论"), favorites: read("收藏") };
  // 卡片文案与状态会先于异步指标出现；不能把这时的缺数当作最终结果。
  return Object.values(metrics).every(metric => metric.value !== null && metric.precision === "exact") ? metrics : null;
}
