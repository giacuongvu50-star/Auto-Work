import { useState } from 'react';
import type { TopicDiscovery as Discovery } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { heatText, platformLabel, snapshotHits, sourceLabel, type Suggestion } from './topicDiscoveryModel';

export default function TopicSuggestionCard({ state, suggestion, materialCovers, busy, onCreate, onOpen }: {
  state: Discovery;
  suggestion: Suggestion;
  materialCovers: Record<string, string>;
  busy: boolean;
  onCreate: () => void;
  onOpen: () => void;
}) {
  const [coverBroken, setCoverBroken] = useState(false);
  const hit = snapshotHits(state, suggestion)[0];
  const hotspotCover = snapshotHits(state, suggestion).map(item => item.coverUrl).find(Boolean);
  const materialCover = suggestion.materialIds.map(id => materialCovers[id]).find(Boolean);
  // 热点原图优先；话题类没有原图时用平台风格标题卡，不用素材冒充热点。
  const cover = hotspotCover ?? (!hit ? materialCover : hit.kind !== 'topic' ? materialCover : undefined);
  const coverKind = hotspotCover ? 'hotspot' : cover ? 'material' : 'none';
  const kind = state.direction?.platform === 'douyin' ? 'video' : 'image';
  return <article className="topic-card" data-platform={state.direction?.platform} data-kind={kind}>
    <div className="topic-card-visual">
      {cover && !coverBroken
        ? <img src={cover} alt={hit?.title ? `${hit.title} 封面` : '选题封面'} loading="lazy" referrerPolicy="no-referrer" onError={() => setCoverBroken(true)} />
        : <div className="topic-card-poster"><span>{kind === 'video' ? '视频选题' : '图文选题'}</span><strong>{hit?.kind === 'topic' ? hit.title : suggestion.angle || hit?.title || '围绕你的方向做一条'}</strong></div>}
      {coverKind !== 'none' && <span className="topic-card-cover-note">{coverKind === 'hotspot' ? '热点原图' : '你的素材预览'}</span>}
      <div className="topic-card-topline"><span>{platformLabel(state.direction?.platform ?? 'xiaohongshu')}</span>{hit && <span>{hit.rankKind === 'list-order' ? '列表第' : '热点第'} {hit.rank} 位</span>}</div>
      {kind === 'video' && <span className="topic-card-play" aria-hidden="true">▶</span>}
      {heatText(hit) && <span className="topic-card-heat">热度 {heatText(hit)}</span>}
    </div>
    <div className="topic-card-body">
      <div className="topic-card-meta"><small className="topic-card-source">{sourceLabel(state, suggestion)}</small>{hit && <a className="topic-card-origin" href={hit.url} target="_blank" rel="noreferrer">看原热点</a>}</div>
      <h3>{suggestion.title}</h3>
      <p className="topic-card-reason">{suggestion.reason}</p>
      <div className="topic-card-chips">{suggestion.dimensions?.slice(0, 3).map(dimension => <span key={dimension.key} data-tone={dimension.tone}>{dimension.label}</span>)}<span>{suggestion.materialIds.length ? `${suggestion.materialIds.length} 份素材` : '需补素材'}</span></div>
      <div className="topic-card-actions"><Button disabled={busy} onClick={onCreate}>做这个，进入制作</Button><Button variant="ghost" onClick={onOpen}>看方案</Button></div>
    </div>
  </article>;
}
