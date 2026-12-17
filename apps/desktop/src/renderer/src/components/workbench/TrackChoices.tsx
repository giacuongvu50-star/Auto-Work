import type { TrackRecommendation } from '@gravity/core';

/**
 * 赛道推荐的可点击选项：直接点选，不再要求用户把推荐名手打一遍。
 * 仅在个人线尚未选定赛道时显示；选定后收起，改选可在右侧「这次对话的背景」完成。
 */
export default function TrackChoices({ recommendations, disabled = false, onSelect, onNone }: {
  recommendations: TrackRecommendation[];
  disabled?: boolean;
  onSelect: (recommendation: TrackRecommendation) => void;
  onNone?: () => void;
}) {
  if (!recommendations.length) return null;
  return <section className="mb-2 flex flex-wrap items-center gap-2" aria-label="选择先试的赛道">
    <span className="mr-1 text-xs text-muted-foreground">先试哪个赛道？</span>
    {recommendations.slice(0, 3).map((recommendation, index) => <button
      key={recommendation.trackId ?? `${recommendation.trackName}-${index}`}
      type="button"
      disabled={disabled}
      title={recommendation.reason ? `推荐理由：${recommendation.reason}` : undefined}
      onClick={() => onSelect(recommendation)}
      className="inline-flex items-center gap-2 rounded-full border border-primary-border bg-card px-3.5 py-1.5 text-xs text-[#4c1d95] shadow-sm transition-colors hover:bg-primary-soft-2 disabled:opacity-50"
    >
      <strong className="font-medium">{recommendation.trackName}</strong>
      <span className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">匹配 {recommendation.fitScore}</span>
    </button>)}
    {onNone && <button
      type="button"
      disabled={disabled}
      onClick={onNone}
      className="px-1 text-xs text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
    >
      都不太合适
    </button>}
  </section>;
}
