import { Clapperboard, ListVideo, Music2, Play, Search } from 'lucide-react';
import { videoReferenceChoice, type VideoReferenceBrief } from '@gravity/core';
import { Button } from '@/components/ui/button';

const icons={opening:Play,structure:ListVideo,visual:Clapperboard,sound:Music2};
export const referenceTime=(start:number,end:number)=>start===end?`${start.toFixed(1)} 秒`:`${start.toFixed(1)}–${end.toFixed(1)} 秒`;
export default function VideoReferenceInsights({brief,value='',disabled=false,onBorrow}:{brief:VideoReferenceBrief;value?:string;disabled?:boolean;onBorrow?:(text:string)=>void}) {
  return <section className="video-reference-insights" aria-label="参考拆解">
    <h4>参考里值得借鉴的地方</h4>
    <p className="video-reference-capability"><Search size={18} aria-hidden="true"/>{brief.notice}</p>
    <p>下面是表达方式的建议，不能据此认定流量原因。{onBorrow?'选中后可在想法里直接改。':''}</p>
    {!brief.points.length&&<p>这段参考还没有足够明确的借鉴点，可以直接按你的想法制作。</p>}
    <ul>{brief.points.map(point=>{
      const Icon=icons[point.kind],sources=point.evidenceIds.flatMap(id=>brief.evidence.find(e=>e.id===id)??[]);
      const choice=videoReferenceChoice(point),selected=value.split('\n').includes(choice);
      return <li key={point.id}>
        <div className={`video-reference-point-title video-reference-point-${point.kind}`}><Icon size={20} aria-hidden="true"/><strong>{point.title}</strong><span>{sources.map(e=>referenceTime(e.start,e.end)).join('、')}</span></div>
        <p><strong>参考表现：</strong>{sources.map(e=>e.picture).join('；').slice(0,160)}{sources.map(e=>e.picture).join('；').length>160?'…':''}</p>
        <p><strong>可借鉴之处：</strong>{point.why}</p>
        {onBorrow&&<Button variant="outline" aria-pressed={selected} disabled={disabled||selected||value.length+choice.length+1>2000} onClick={()=>onBorrow([value.trim(),choice].filter(Boolean).join('\n'))}>{selected?'已加入想法':`借鉴：${point.title}`}</Button>}
      </li>;
    })}</ul>
    <details><summary>查看时间段、参考原话与不确定项</summary>
      {brief.evidence.map(e=><div key={e.id} className="video-reference-evidence">
        <strong>{referenceTime(e.start,e.end)}</strong><p>{e.picture}</p>
        {e.action&&<p>动作：{e.action}</p>}{e.camera&&<p>镜头：{e.camera}</p>}
        {e.speech&&<p><strong>参考原话（不是本片台词）：</strong>{e.speech}</p>}
        {e.sound&&<p>声音：{e.sound}</p>}{e.uncertainty&&e.uncertainty!=='无'&&<p>待核对：{e.uncertainty}</p>}
      </div>)}
    </details>
  </section>;
}
