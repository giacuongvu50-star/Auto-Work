import { useState } from 'react';
import { ArrowRight, ChevronDown, ExternalLink, Lightbulb, CheckCircle2, CircleHelp, Quote, Repeat2, Sparkles } from 'lucide-react';
import { GROWTH_CAUSES, summarizeGrowthFollowups, type GrowthFollowup, type GrowthIdea, type GrowthInsight } from '@gravity/core';
import ChannelIcon from '@/components/layout/ChannelIcon';

const time=(value:number)=>new Date(value).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
const number=(value:number)=>value.toLocaleString('zh-CN',{maximumFractionDigits:2});
const percent=(value:number)=>`${(value*100).toFixed(2)}%`;
const brief=(text:string,length=88)=>text.length>length?text.slice(0,length).trimEnd()+'…':text;
const statuses={clue:'找到线索',unsupported:'现有证据不支持',unknown:'还不能判断'};
export default function GrowthReport({insight,followups,initiallyOpen,busy,onChoose,onOpenTask,onOpenData}:{insight:GrowthInsight;followups:GrowthFollowup[];initiallyOpen:boolean;busy:boolean;onChoose:(idea:GrowthIdea)=>void;onOpenTask:(id:string)=>void;onOpenData?:()=>void}) {
  const [open,setOpen]=useState(initiallyOpen);
  const {signal,diagnosis,performance}=insight;
  const primary=insight.hypotheses.find(h=>h.id===diagnosis?.primaryHypothesisId);
  const groups=[...new Set(followups.map(f=>`${f.experiment.insightId}:${f.experiment.hypothesisId}`))];
  const multiple=signal.baseline?.median?signal.views/signal.baseline.median:undefined;
  return <article className="gl-report">
    <header className="gl-work-header"><ChannelIcon channel={signal.channel} size={32}/><div><h3>{signal.title}</h3><p>发布约 {Math.round(signal.ageHours)} 小时的表现 · 数据截至 {time(signal.capturedAt)}</p></div><button className="wb-link gl-disclosure" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'收起':'展开'}<ChevronDown size={15}/></button></header>
    <div className="gl-conclusion">
      <div className="gl-comparison"><span><strong>{number(signal.views)}</strong> 次播放／阅读</span>{multiple!==undefined?<b>同类对照的 {number(multiple)} 倍</b>:!signal.baseline&&<span>对照不足</span>}</div>
      <div className="gl-point-label gl-reason-color"><Lightbulb size={17}/><span>主要原因</span><small className="gl-uncertain"><CircleHelp size={12}/>{diagnosis?.verdict==='leading_clue'?'待验证':'证据不足'}</small></div>
      <h4>{diagnosis?.headline??'更新数据后，查看原因判断'}</h4>
    </div>
    {open&&<div className="gl-report-body">
      <div className="gl-core-layout"><section className="gl-key-evidence"><h4 className="gl-point-label gl-evidence-color"><CheckCircle2 size={17}/>关键证据</h4>
        {diagnosis?diagnosis.evidence.slice(0,2).map((e,i)=><div className="gl-evidence-line" key={`${e.sourceId}-${i}`}><Quote size={15}/><p>{brief(e.quote,60)}</p></div>):<p className="gl-caption">这份旧版复盘还缺少直接依据。</p>}
      </section><aside className="gl-next"><h4 className="gl-point-label gl-action-color"><ArrowRight size={17}/>{diagnosis?.verdict==='insufficient'?'下一条先试试':'下一条这样做'}</h4>
        {insight.ideas.slice(0,1).map(idea=>{
          const linked=followups.find(f=>f.experiment.insightId===insight.id&&f.experiment.ideaId===idea.id);
          return <article className="gl-featured-idea" key={idea.id}><h5>{brief(idea.topic,60)}</h5><p><span className="gl-evidence-color"><Repeat2 size={14}/>保留</span>{brief(idea.keep,44)}</p><p><span className="gl-action-color"><Sparkles size={14}/>只改</span>{brief(idea.change,44)}</p>{linked?<button className="wb-link" disabled={linked.status==='unavailable'} onClick={()=>onOpenTask(linked.experiment.taskId)}>{linked.status==='unavailable'?'任务已不可用':'查看已安排任务'}<ArrowRight size={14}/></button>:<button className="wb-primary" disabled={busy} onClick={()=>onChoose(idea)}>安排这条<ArrowRight size={14}/></button>}</article>;
        })}
        {insight.ideas.length>1&&<details className="gl-other-ideas"><summary>其他选题（{insight.ideas.length-1}）</summary>{insight.ideas.slice(1).map(idea=>{const linked=followups.find(f=>f.experiment.insightId===insight.id&&f.experiment.ideaId===idea.id);return <div key={idea.id}><strong>{idea.topic}</strong><p>保留：{idea.keep}<br/>只改：{idea.change}</p><button className="wb-link" disabled={busy||linked?.status==='unavailable'} onClick={()=>linked?onOpenTask(linked.experiment.taskId):onChoose(idea)}>{linked?'查看已安排任务':'安排这条'}<ArrowRight size={13}/></button></div>;})}</details>}
      </aside></div>
      <details className="gl-expanded-analysis"><summary>查看完整分析与制作建议<ChevronDown size={14}/></summary>
        <p>{diagnosis?.mechanism??insight.summary}</p>
        {primary&&<p className="gl-caption">其他可能：{primary.alternative}</p>}
        {diagnosis?.evidence.map((e,i)=>{const source=insight.sources.find(s=>s.id===e.sourceId);return <div className="gl-full-evidence" key={i}><strong>{e.meaning}</strong><blockquote>{e.quote}</blockquote><small>{source?.title} · {source&&time(source.capturedAt)}</small>{source?.url&&/^https?:\/\//.test(source.url)&&<a className="wb-link" href={source.url} target="_blank" rel="noreferrer"><ExternalLink size={13}/>来源作品</a>}</div>;})}
        {performance&&performance.rates.length>0&&<div className="gl-rate-comparison"><h4>互动率对照</h4><table><caption>使用同次快照的播放／阅读作分母，同类作品取中位数。</caption><thead><tr><th scope="col">观察项</th><th scope="col">这条</th><th scope="col">同类作品</th></tr></thead><tbody>{performance.rates.map(r=><tr key={r.key}><th scope="row">{r.label}</th><td>{percent(r.rate)}</td><td>{r.baselineRate===undefined?'对照不足':percent(r.baselineRate)}</td></tr>)}</tbody></table></div>}
        {performance?.interval&&<p className="gl-caption">{time(performance.interval.from)} → {time(performance.interval.to)}，新增 {number(performance.interval.addedViews)} 次播放／阅读。</p>}
        {diagnosis&&<div className="gl-cause-checks"><h4>逐项核对原因</h4>{diagnosis.checks.map(check=><div className="gl-cause-row" key={check.cause}><div><strong>{GROWTH_CAUSES[check.cause]}</strong><span data-status={check.status}>{check.status==='clue'?<CheckCircle2 size={13}/>:<CircleHelp size={13}/>} {statuses[check.status]}</span></div><p>{check.finding}</p>{check.status==='unknown'&&<small>缺少：{check.needed}</small>}</div>)}</div>}
        {insight.ideas.map(idea=><div className="gl-full-idea" key={idea.id}><h4>{idea.topic}</h4><p>开头：{idea.hook}</p><p>给谁看：{idea.audience}</p><ol>{idea.outline.map((line,i)=><li key={i}>{line}</li>)}</ol></div>)}
        {diagnosis&&<div className="gl-next-check"><h4>发布后看什么</h4><p>{diagnosis.nextCheck}</p><button className="wb-link" disabled={!onOpenData} onClick={onOpenData}>核对作品数据<ArrowRight size={14}/></button></div>}
      </details>
      <details className="gl-policy"><summary>查看完整依据与本次缺少的资料</summary><ul>{insight.notices.map((n,i)=><li key={i}>{n}</li>)}</ul>{insight.sources.map(s=><div className="gl-raw-source" key={s.id}><strong>{s.title}</strong><p>{s.text}</p><small>{time(s.capturedAt)}</small></div>)}</details>
      {followups.length>0&&<details className="gl-followups"><summary>查看后续作品表现（{followups.length}）</summary>{groups.map(group=>{const rows=followups.filter(f=>`${f.experiment.insightId}:${f.experiment.hypothesisId}`===group);return <div key={group}><p>{summarizeGrowthFollowups(rows)}</p>{rows.map(f=><div className="gl-followup" key={f.experiment.id}><strong>{f.experiment.topic}</strong><span>{f.message}</span>{f.observation&&<small>发布约 {Math.round(f.observation.ageHours)} 小时 · 累计 {number(f.observation.views)} · {time(f.observation.capturedAt)}</small>}</div>)}</div>;})}</details>}
    </div>}
  </article>;
}
