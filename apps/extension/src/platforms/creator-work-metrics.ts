import { parseVisibleCount, zhihuId, type CollectionSamples, type CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';

/** 唯一作品链接所在的最小指标卡片；不依赖标题相似匹配。 */
export function zhihuCreatorMetrics(doc: Document, task: CollectionTask, loggedId: string | null): CollectionSamples | null {
  if (!loggedId) return null;
  if (loggedId !== task.expectedAccountId) throw Error('知乎后台登录账号与 Gravity 所选账号不一致');
  const idOf = (href: string) => zhihuId(href, 'article') ?? zhihuId(href, 'answer') ?? zhihuId(href, 'pin');
  const links = [...doc.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(a => idOf(a.href) === task.noteId);
  const cards = new Set<Element>();
  for (const link of links) {
    let card: Element | null = link;
    for (let depth = 0; card && card !== doc.body && depth < 12; depth++, card = card.parentElement) {
      const text = (card as HTMLElement).innerText ?? card.textContent ?? '';
      if (!/(?:阅读|播放)/.test(text) || !/赞同/.test(text)) continue;
      const ids = new Set([...card.querySelectorAll<HTMLAnchorElement>('a[href]')].map(a => idOf(a.href)).filter(Boolean));
      if (ids.size !== 1 || !ids.has(task.noteId)) break;
      if (/([\d,]+(?:\.\d+)?[万亿]?)\s*\n\s*(?:阅读|播放)/.test(text)) { cards.add(card); break; }
    }
  }
  // 多个链接可能命中同一张卡片；仅保留最内层，拒绝多个作品卡片。
  const unique = [...cards].filter(card => ![...cards].some(other => other !== card && card.contains(other)));
  if (unique.length !== 1) return null;
  const text = (unique[0] as HTMLElement).innerText ?? unique[0]!.textContent ?? '';
  const read = (label: string) => { const matches = [...text.matchAll(new RegExp(`(?:^|\\n)\\s*([\\d,]+(?:\\.\\d+)?[万亿]?)\\s*\\n\\s*(?:${label})(?=\\s|$)`, 'g'))]; return parseVisibleCount(matches.length === 1 ? matches[0]![1]! : null); };
  const metrics = { views: read('阅读|播放'), likes: read('赞同'), comments: read('评论'), favorites: read('收藏') };
  return metrics.views.value === null ? null : metrics;
}

/** 后台详情页 URL 锁定视频 ID；仅读语义 metric key 对应的可见累计数。 */
export function douyinDetailMetrics(doc: Document, href: string, task: CollectionTask): CollectionSamples | null {
  const url = new URL(href);
  if (url.origin !== 'https://creator.douyin.com' || url.pathname !== `/creator-micro/work-management/work-detail/${task.noteId}`) return null;
  const read = (key: string) => {
    const elements = [...doc.querySelectorAll<HTMLElement>(`[data-metric-key="${key}"]`)];
    if (elements.length !== 1) return parseVisibleCount(null);
    const value = elements[0]!.querySelector('[class*="metric-item__value-"]')?.textContent?.trim();
    const unit = elements[0]!.querySelector('[class*="metric-item__unit-"]')?.textContent?.trim() ?? '';
    return parseVisibleCount(value ? value + unit : null);
  };
  const metrics = { views: read('view_count'), likes: read('like_count'), comments: read('comment_count'), favorites: read('collect_count') };
  // 部分版本的收藏 key 为 favorite_count，只有对应唯一节点时使用。
  if (metrics.favorites.value === null) metrics.favorites = read('favorite_count');
  return metrics.views.value === null ? null : metrics;
}
