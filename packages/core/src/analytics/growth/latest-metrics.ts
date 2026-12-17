import type { MetricEntry } from '../../types';
export const NUMERIC_METRICS = ['views', 'likes', 'comments', 'favorites', 'shares', 'clicks', 'signups'] as const;
/** 总览投影：逐字段取最近有效值，不改写历史快照，不把旧值标为本次采集。 */
export function latestAvailableMetric(entries: MetricEntry[]): MetricEntry | null {
  if (!entries.length) return null;
  // Older servers saved the collected sample but omitted its numeric projection.
  // Recover from the same snapshot before falling back to an older observation.
  const normalized = entries.map(entry => {
    const value = { ...entry };
    for (const key of ['views', 'likes', 'comments', 'favorites'] as const) {
      const sample = entry.collection?.metrics[key];
      if (sample && typeof sample.value === 'number' && Number.isFinite(sample.value)) value[key] = sample.value;
    }
    return value;
  });
  const sorted = normalized.sort((a, b) => b.capturedAt - a.capturedAt || b.id.localeCompare(a.id));
  const newest = sorted[0]!;
  const sameRecord = sorted.filter(entry => entry.publishRecordId === newest.publishRecordId && entry.profileId === newest.profileId);
  const result: MetricEntry = { ...newest, retainedMetrics: {} };
  for (const key of NUMERIC_METRICS) {
    if (typeof newest[key] === 'number' && Number.isFinite(newest[key])) continue;
    const previous = sameRecord.find(entry => typeof entry[key] === 'number' && Number.isFinite(entry[key]));
    if (!previous) continue;
    result[key] = previous[key];
    const sample = key === 'views' || key === 'likes' || key === 'comments' || key === 'favorites' ? previous.collection?.metrics[key] : undefined;
    result.retainedMetrics![key] = { capturedAt: previous.capturedAt, source: previous.collection ? 'visible_page' : 'manual', precision: sample?.precision === 'approximate' ? 'approximate' : 'exact' };
  }
  if (!Object.keys(result.retainedMetrics!).length) delete result.retainedMetrics;
  return result;
}
