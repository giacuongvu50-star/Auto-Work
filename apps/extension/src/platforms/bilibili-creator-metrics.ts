import { bilibiliId, parseVisibleCount, type CollectionBatch, type CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';

/** 只读取本人已通过列表中 BV 唯一匹配的卡片，不从相邻稿件或投币取值。 */
export function bilibiliCreatorMetrics(doc: Document, task: CollectionTask, mid: string | null): CollectionBatch['metrics'] | null {
  if (mid !== task.expectedAccountId) throw new Error('B 站创作者登录账号与目标账号不一致');
  if (new URL(doc.URL).searchParams.get('group') !== 'pubed') return null;
  const currentFilters = [...doc.querySelectorAll('.split-item .txt-item.current')];
  const filters = currentFilters.length ? currentFilters : [...doc.querySelectorAll('.split-item.active .txt-item')];
  if (filters.length !== 1 || !/^已(?:通过|发布)\s+\d+$/.test(filters[0]!.textContent?.trim() ?? '')) return null;
  const cards = [...doc.querySelectorAll('.article-card')].filter(card => {
    const links = [...card.querySelectorAll('.meta-title a.name[href]')];
    return links.length === 1 && bilibiliId(new URL(links[0]!.getAttribute('href')!, 'https://member.bilibili.com').href, 'video') === task.noteId;
  });
  if (cards.length !== 1) return null;
  const read = (label: string) => {
    const rows = cards[0]!.querySelectorAll(`.view-stat[title="${label}"] .icon-text`);
    return parseVisibleCount(rows.length === 1 ? rows[0]!.textContent : null);
  };
  const metrics = { likes: read('点赞'), favorites: read('收藏'), comments: read('评论'), views: read('播放') };
  return Object.values(metrics).some(metric => metric.value !== null) ? metrics : null;
}
