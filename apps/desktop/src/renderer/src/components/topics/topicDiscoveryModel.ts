import type { TopicDiscovery as Discovery } from '@gravity/core';

export type Suggestion = NonNullable<Discovery['suggestions']>[number];
export type Snapshot = NonNullable<Discovery['snapshot']>;
export type SnapshotItem = Snapshot['items'][number];
export type SourceLink = NonNullable<Discovery['sources']>[number];

export const platformLabel = (platform: 'xiaohongshu' | 'douyin') => platform === 'douyin' ? '抖音' : '小红书';

/** 当前状态里所有可引用的热点/搜索作品；同步搜索加入 relatedHot 后仍然只读一处。 */
export function allHotItems(state: Discovery): SnapshotItem[] {
  return [...(state.relatedHot?.items ?? []), ...(state.snapshot?.items ?? [])];
}

export function snapshotHits(state: Discovery, suggestion: Suggestion): SnapshotItem[] {
  return allHotItems(state).filter(item => suggestion.sourceIds.includes(item.id));
}

export function sourceLinks(state: Discovery, suggestion: Suggestion): SourceLink[] {
  return (state.sources ?? []).filter(source => suggestion.sourceIds.includes(source.id));
}

export function sourceLabel(state: Discovery, suggestion: Suggestion): string {
  const hit = snapshotHits(state, suggestion).length > 0;
  if (hit) {
    if (state.relatedHot?.items.some(item => suggestion.sourceIds.includes(item.id))) return '按方向搜索的相关热点';
    return state.snapshot?.sourceKind === 'creator' ? '有创作中心热点依据' : '有公开话题榜依据';
  }
  return suggestion.sourceIds.length ? '有公开搜索线索' : '普通选题建议';
}

export function heatText(item?: SnapshotItem): string | undefined {
  return item?.heatText
    ?? (item?.metrics.heat !== undefined ? new Intl.NumberFormat('zh-CN', { notation: 'compact' }).format(item.metrics.heat) : undefined)
    ?? (item?.metrics.views !== undefined ? `${new Intl.NumberFormat('zh-CN', { notation: 'compact' }).format(item.metrics.views)} 播放` : undefined);
}

/** 与当前方向/选题有关的热点才进默认首屏；否则用户只会看到一堆无关的巧克力、美食榜。 */
export function isRelevantHot(item: SnapshotItem, state: Discovery): boolean {
  if (state.suggestions?.some(suggestion => suggestion.sourceIds.includes(item.id))) return true;
  const direction = state.direction;
  if (!direction) return true;
  const itemText = [item.title, ...(item.relatedWorks?.map(work => work.title ?? '') ?? [])].join(' ').toLowerCase();
  if (direction.keywords.some(keyword => keyword.length >= 2 && (itemText.includes(keyword.toLowerCase()) || keyword.toLowerCase().includes(item.title.toLowerCase())))) return true;
  const sourceText = [direction.summary, direction.audience, direction.resources, ...direction.keywords].join(' ').toLowerCase();
  const grams = (text: string) => new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, index) => text.slice(index, index + 2)).filter(gram => /[一-鿿]/.test(gram)));
  const sourceGrams = grams(sourceText), itemGrams = grams(itemText);
  let overlap = 0;
  for (const gram of sourceGrams) if (itemGrams.has(gram)) overlap++;
  return overlap >= 3;
}
