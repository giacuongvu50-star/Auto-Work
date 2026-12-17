import type { TopicDiscovery as Discovery } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { snapshotHits, sourceLabel, sourceLinks, type Suggestion } from './topicDiscoveryModel';

export default function TopicDetailPanel({ state, suggestion, busy, onClose, onCreate }: {
  state: Discovery;
  suggestion: Suggestion;
  busy: boolean;
  onClose: () => void;
  onCreate: () => void;
}) {
  return <div className="topic-detail-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <aside className="topic-detail" role="dialog" aria-modal="true" aria-label="选题完整方案">
      <div className="topic-detail-head"><div><small>{sourceLabel(state, suggestion)}</small><h2>{suggestion.title}</h2></div><Button type="button" variant="ghost" aria-label="关闭方案" onClick={onClose}>关闭</Button></div>
      <div className="topic-detail-body">
        <p>{suggestion.reason}</p>
        <section><h3>可以这样展开</h3><p>{suggestion.angle}</p></section>
        <section><h3>素材</h3><p>{suggestion.materialIds.length ? `可从 ${suggestion.materialIds.length} 份已有素材中选用，制作前仍会核对实际画面。` : '还需要补充相关素材，确定选题后再准备。'}</p></section>
        {suggestion.dimensions?.length ? <section><h3>判断依据</h3><div className="topic-dimensions">{suggestion.dimensions.map(dimension => <div key={dimension.key} data-tone={dimension.tone}><strong>{dimension.label}</strong><span>{dimension.detail}</span>{dimension.evidence?.length ? <small>{dimension.evidence.join(' · ')}</small> : null}</div>)}</div></section> : null}
        <section><h3>创作依据</h3>{snapshotHits(state, suggestion).length ? snapshotHits(state, suggestion).map(item => <p key={item.id}><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a> · {item.rankKind === 'list-order' ? '列表第' : '来源榜第'} {item.rank} 位</p>) : <p>来自你的方向与制作条件，没有借用热点排名。</p>}{sourceLinks(state, suggestion).map(source => <p key={source.id}><a href={source.url} target="_blank" rel="noreferrer">{source.title}</a> · 公开搜索线索，非上榜证明</p>)}</section>
      </div>
      <div className="topic-detail-actions"><Button disabled={busy} onClick={onCreate}>做这个，进入制作</Button></div>
    </aside>
  </div>;
}
