import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { heatText, type SnapshotItem } from './topicDiscoveryModel';

/** 平台热点/搜索作品卡：有原图用原图；话题没有原图时用紧凑的平台风格标题卡。 */
export default function HotspotCard({ item, platform, busy = false, onCreate }: {
  item: SnapshotItem;
  platform: 'xiaohongshu' | 'douyin';
  busy?: boolean;
  onCreate?: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const hot = heatText(item);
  return <article className="topic-hot-card" data-platform={platform} data-kind={item.kind}>
    <a className="topic-hot-link" href={item.url} target="_blank" rel="noreferrer">
      <div className="topic-hot-visual">
        {item.coverUrl && !broken
          ? <img src={item.coverUrl} alt={item.title} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
          : <div className="topic-hot-poster"><span>#{item.rank}</span><strong>{item.title}</strong></div>}
        <span className="topic-hot-rank">#{item.rank}</span>
      </div>
      <div className="topic-hot-meta">
        {item.coverUrl && !broken ? <strong>{item.title}</strong> : null}
        <small>{item.kind === 'topic' ? '话题' : item.kind === 'video' ? '视频' : '作品'}{hot ? ` · ${hot}` : ''}</small>
      </div>
    </a>
    {onCreate ? <Button size="sm" disabled={busy} onClick={onCreate}>做这个热点</Button> : null}
  </article>;
}
