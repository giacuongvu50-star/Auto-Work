import {fileUrl} from '@/lib/fileUrl';
import OpenInPlayer from '../generation/OpenInPlayer';
import GeneratedImagePreview from '../images/GeneratedImagePreview';
import {useEffect,useRef,useState} from 'react';
import {creativeWorkUrl,creativeBorrowOptions,type CreativeBorrow,type CreativeGuidance,type CreativeKind,type CreativeWorkSet,type CreativeWorkChoice} from '@gravity/core';
import {Button} from '@/components/ui/button';
const metricNames:Record<string,string>={views:'阅读/播放',likes:'点赞',comments:'评论',collects:'收藏',shares:'分享',heat:'热度',fans:'作者粉丝'};
export function WorkChoiceView({choice}:{choice:CreativeWorkChoice}){
 return <div><strong>已选作品：{choice.advice.work.title}</strong><p>本次借鉴：{creativeBorrowOptions[choice.borrow]}</p>{choice.advice.work.url&&<p><a href={choice.advice.work.url} target="_blank" rel="noreferrer">查看所选原作</a></p>}<p>{choice.advice.fit}</p><p>需要核对或补充：{choice.advice.needs}</p></div>;
}
export default function CreativeWorksPanel({taskId,kind,guidance,disabled,onSelected,beforeRecommend,platformOnly=false}:{platformOnly?:boolean;beforeRecommend?:()=>Promise<void>;taskId:string;kind:CreativeKind;guidance:CreativeGuidance;disabled:boolean;onSelected:(choice:CreativeWorkChoice|undefined)=>void}){
 const [set,updateSet]=useState<CreativeWorkSet>(),[choice,updateChoice]=useState<CreativeWorkChoice>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[parts,setParts]=useState<Record<string,CreativeBorrow>>({}),[viewed,setViewed]=useState<Record<string,boolean>>({}),[playable,setPlayable]=useState<Record<string,boolean>>({}),[failed,setFailed]=useState<Record<string,boolean>>({});
 const alive=useRef(true),lock=useRef(false);
 useEffect(()=>{alive.current=true;void window.gravity.creative.workState(taskId,kind).then(s=>{if(!alive.current)return;updateSet(s.set);updateChoice(s.choice);setError(s.error??'');onSelected(s.choice);}).catch(e=>{if(alive.current)setError(String(e.message??e));});return()=>{alive.current=false;};},[]);
 const items=set?.items.filter(({work})=>!platformOnly||!!work.url&&!!creativeWorkUrl(work.url,guidance.platform));
 const stale=set&&JSON.stringify(set.guidance)!==JSON.stringify(guidance);
 async function run(action:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await action();}catch(e){if(alive.current)setError(e instanceof Error?e.message:String(e));}finally{lock.current=false;if(alive.current)setBusy(false);}}
 return <section className="creative-works" aria-label="具体作品推荐">
  <h3>{guidance.purpose==='product'?'选择推广参考作品':'找适合你持续创作的作品参考'}</h3>
  <p>{guidance.purpose==='product'?'围绕顾客、使用场景、卖点与证据比较；高互动不代表高成交。':'围绕账号方向、观众和制作条件比较；不只看大账号的点赞数。'}</p>
  <Button disabled={disabled||busy} onClick={()=>void run(async()=>{await beforeRecommend?.();const next=await window.gravity.creative.recommendWorks(taskId,kind,platformOnly);if(alive.current){updateSet(next);setViewed({});setPlayable({});setFailed({});}})}>{busy?'正在处理作品…':set?'重新推荐具体作品':platformOnly?'查找同平台参考作品':'推荐具体作品'}</Button>
  <p>直接搜索当前平台，再根据创作方向筛选。需要平台登录或验证时，请在 Gravity 参考窗口完成。</p>
  {error&&<p role="alert">{error}</p>}{stale&&<p role="status">创作条件已更新，请重新推荐。</p>}
  {platformOnly&&!choice&&<p>当前任务尚未选定平台参考作品。</p>}
  {choice&&<WorkChoiceView choice={choice}/>}
  {(choice||error)&&<Button variant="outline" disabled={disabled||busy} onClick={()=>void run(async()=>{await window.gravity.creative.clearWork(taskId,kind);if(alive.current){updateChoice(undefined);onSelected(undefined);}})}>这次不使用参考</Button>}
  {set?.notices.map((n,i)=><p key={i}>{n}</p>)}
  {platformOnly&&set&&!items?.length&&<p>本次没有找到可核验原链接的同平台作品。可在参考窗口登录后重新查找，或粘贴原作链接。</p>}
  {!platformOnly&&set&&!items?.length&&<p>本次未获得可推荐作品，请查看上方原因。可以调整创作方向，或在“调整参考和素材”中导入原文件，再重新推荐；不会拿话题或示例补齐。</p>}
  {set&&items?.map(({work,fit,borrow,avoid,needs})=><article key={work.id}>
   <h4>{work.title}</h4><p>{work.source==='hotlist'?'作品榜记录':work.source==='library'?'参考库作品':'公开搜索候选'} · {work.readStatus}</p>
   {work.localFile?(kind==='video'?<video controls playsInline preload="metadata" src={fileUrl(work.localFile)} aria-label={'参考视频：'+work.title} onPlay={()=>setPlayable(v=>({...v,[work.id]:true}))} onError={()=>{setFailed(v=>({...v,[work.id]:true}));setViewed(v=>({...v,[work.id]:false}));}}/>:<><GeneratedImagePreview filePath={work.localFile} title={work.title} unavailableText="参考画面未能加载，请导入原文件后重新推荐。" onUnavailable={()=>{setFailed(v=>({...v,[work.id]:true}));setViewed(v=>({...v,[work.id]:false}));}}/></>):<Button variant="outline" disabled={disabled||busy||!!stale} onClick={()=>void run(async()=>{const preview=await window.gravity.creative.previewWork(taskId,kind,set.id,work.id);if(alive.current)updateSet(v=>v?{...v,items:v.items.map(i=>i.work.id===work.id?{...i,work:preview}:i)}:v);})}>{work.webPreviewOpened?'再次查看参考':'在 App 内查看参考'}</Button>}
   {failed[work.id]&&<div className="space-y-2"><p role="alert">原媒体暂时无法预览，请在“调整参考和素材”中导入可播放的原文件，再重新推荐。</p>{kind==='video'&&work.localFile&&<OpenInPlayer filePath={work.localFile} label="用系统播放器查看视频"/>}</div>}
   {work.url&&<p><a href={work.url} target="_blank" rel="noreferrer">查看原作品</a></p>}
   {work.observation?<details><summary>查看作品表现数据与来源</summary><p>{Object.entries(work.observation.metrics).map(([k,n])=>(metricNames[k]??k)+' '+n.toLocaleString('zh-CN')).join(' · ')||'来源未提供可用指标'}</p><p>采集于 {new Date(work.observation.capturedAt).toLocaleString('zh-CN')}{Date.now()-work.observation.capturedAt>7200000?' · 历史记录，不代表当前表现':''}</p>{work.observation.publishedAt&&<p>来源发布时间：{work.observation.publishedAt}</p>}{work.observation.author&&<p>来源作者：{work.observation.author}</p>}<p>{work.observation.scope}</p><a href={work.observation.sourceUrl} target="_blank" rel="noreferrer">查看数据来源</a></details>:<p>热度未验证：没有可核验的作品指标，不能称为爆款。</p>}
   <dl><dt>为什么适合你</dt><dd>{fit}</dd><dt>可以尝试借鉴什么</dt><dd>{borrow}</dd><dt>哪些不能照搬</dt><dd>{avoid}</dd><dt>素材够不够</dt><dd>{needs}</dd></dl>
   <p>以上是根据标题、摘要和制作条件提出的初步建议。先看原作品再判断是否喜欢；准备方案时才会分析画面，未分析完整音轨或运镜。</p>
   {(work.localFile||work.webPreviewOpened)&&<label><input type="checkbox" checked={!!viewed[work.id]} disabled={disabled||busy||!!failed[work.id]||kind==='video'&&!work.webPreviewOpened&&!playable[work.id]} onChange={e=>setViewed(v=>({...v,[work.id]:e.target.checked}))}/>我已{work.webPreviewOpened?'在参考窗口看过原作品':kind==='video'?'播放并看过这段视频':'查看这份参考画面'}，想借鉴它的表达</label>}
   <label>你想先借鉴哪一部分？<select value={parts[work.id]??'structure'} disabled={disabled||busy} onChange={e=>setParts(v=>({...v,[work.id]:e.target.value as CreativeBorrow}))}>{Object.entries(creativeBorrowOptions).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
   <Button variant="outline" disabled={disabled||busy||!!stale||!viewed[work.id]||!!failed[work.id]} onClick={()=>void run(async()=>{const next=await window.gravity.creative.chooseWork(taskId,kind,set.id,work.id,parts[work.id]??'structure');if(alive.current){updateChoice(next);onSelected(next);}})}>选择这份参考</Button>
  </article>)}
  <p>选择后，作品名称和借鉴点会随新脚本保存。也可以沿用自己的创作想法。</p>
 </section>;
}
