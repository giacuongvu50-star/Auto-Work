import {useEffect,useRef,useState} from 'react';
import { ArrowLeft } from 'lucide-react';
import type {TopicDiscovery as Discovery,TopicPlatformHot} from '@gravity/core';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
import HotspotCard from '@/components/topics/HotspotCard';
import {isRelevantHot,platformLabel,type SnapshotItem} from '@/components/topics/topicDiscoveryModel';
import './topic-discovery.css';

type HotPlatform='xiaohongshu'|'douyin';
/** 已保存的热点是否还在有效期内；过期就静默重新获取，不把两三天前的榜单当当前热点。 */
function hotFresh(state:Discovery){const now=Date.now();return [state.snapshot,state.relatedHot].some(h=>!!h&&h.expiresAt>now)}
function hotKey(state:Discovery){const d=state.direction;return d?`${d.platform}|${d.summary}|${d.keywords.join(',')}`:''}
const cleanIpcError = (err: unknown, fallback = '暂时未完成，请重试') => {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim() || fallback;
};

export default function TopicDiscovery({profileId,onCreated,onBack}:{profileId:string;onCreated:(taskId:string,kind:'image'|'video')=>void;onBack:()=>void}){
 const [state,setState]=useState<Discovery>(),[message,setMessage]=useState(''),[busy,setBusy]=useState(''),[error,setError]=useState(''),[editing,setEditing]=useState(false),[showAllHot,setShowAllHot]=useState(false);
 const [hotLoading,setHotLoading]=useState(false),[hotError,setHotError]=useState('');
 /** 平台切换只改热点来源，不改 state.direction；另一平台数据只缓存在当前页面。 */
 const [viewPlatform,setViewPlatform]=useState<HotPlatform>(),[platformHot,setPlatformHot]=useState<Partial<Record<HotPlatform,TopicPlatformHot>>>({}),[platformBusy,setPlatformBusy]=useState<HotPlatform>(),[platformError,setPlatformError]=useState('');
 const epoch=useRef(0),lock=useRef(false),request=useRef<{id:string;text:string;revision:string}|undefined>(undefined),autoFetched=useRef('');
 useEffect(()=>{const ticket=++epoch.current;setState(undefined);setMessage('');setError('');setBusy('');setViewPlatform(undefined);setPlatformHot({});setPlatformBusy(undefined);setPlatformError('');setHotLoading(false);setHotError('');autoFetched.current='';request.current=undefined;
  void window.gravity.topics.state(profileId).then(s=>{if(epoch.current===ticket)setState(s);}).catch(e=>{if(epoch.current===ticket)setError(cleanIpcError(e,'暂时无法读取热点方向，请重试'));});return()=>{epoch.current++;};},[profileId]);
 useEffect(()=>{setEditing(false);setShowAllHot(false);setViewPlatform(undefined);setPlatformHot({});setPlatformBusy(undefined);setPlatformError('');setHotError('');},[state?.direction,state?.id]);
 // 进来就能看到热点：没有数据或已过期时自动读一次，不要求用户先点按钮。
 // 每个方向只自动尝试一次；失败后由用户点刷新，避免失败→保存→再次自动请求的循环。
 useEffect(()=>{
  if(!state?.direction) return;
  const key=hotKey(state);
  if(autoFetched.current===key) return;
  if(state.confirmed&&hotFresh(state)){autoFetched.current=key;return;}
  if(hotLoading||platformBusy) return;
  autoFetched.current=key;
  void loadHot(false);
 },[state?.direction,state?.id,hotLoading,platformBusy]);
 async function run(label:string,work:()=>Promise<void>){if(lock.current)return;lock.current=true;const ticket=epoch.current;setBusy(label);setError('');try{await work();}catch(e){if(ticket===epoch.current)setError(e instanceof Error?e.message:'暂时未完成，请重试');}finally{lock.current=false;if(ticket===epoch.current)setBusy('');}}
 async function send(text:string){if(!state||!text.trim())return;const ticket=epoch.current;
  if(!request.current||request.current.text!==text.trim()||request.current.revision!==state.id)request.current={id:crypto.randomUUID(),text:text.trim(),revision:state.id};
  const next=await window.gravity.topics.turn(profileId,state.id,request.current.id,text.trim());if(ticket!==epoch.current)return;setState(next);setMessage('');request.current=undefined;
 }
 function createHotspotTask(item: SnapshotItem) {
  return run('正在创建热点任务…', async()=>{const ticket=epoch.current;const result=await window.gravity.topics.createHotspotTask(profileId,state!.id,item.id);if(ticket===epoch.current)onCreated(result.taskId,result.kind);});
 }
 const directionPlatform:HotPlatform|undefined=state?.direction?.platform;
 const activePlatform:HotPlatform=viewPlatform??directionPlatform??'xiaohongshu';
 const viewingOther=!!directionPlatform&&activePlatform!==directionPlatform;
 const platformView=viewingOther?platformHot[activePlatform]:undefined;
 const viewSnapshot=viewingOther?platformView?.snapshot:state?.snapshot;
 const viewRelatedHot=viewingOther?platformView?.relatedHot:state?.relatedHot;
 const viewNotices=viewingOther?(platformView?.notices??[]):(state?.notices??[]);
 // 临时平台的相关作品也要过方向相关性：抖音搜索会把「上线/检查」理解成车辆年检。
 const viewRelatedItems=viewingOther&&state
  ?(viewRelatedHot?.items.filter(item=>isRelevantHot(item,state))??[])
  :(viewRelatedHot?.items??[]);
 const hiddenAltRelated=viewingOther&&!!viewRelatedHot?.items.length&&viewRelatedItems.length===0;
 async function selectPlatform(platform: HotPlatform, force=false) {
  if(!state) return;
  setViewPlatform(platform); setPlatformError('');
  // 方向平台直接用确认时读到的数据；另一平台按需读取并缓存到本页会话。
  // 上一次临时读取还没结束时允许切回方向平台看已有数据，但不再并发发起新读取。
  if(!directionPlatform || platform===directionPlatform || platformBusy || (!force && platformHot[platform])) return;
  const ticket=epoch.current; setPlatformBusy(platform);
  try {
   const result=await window.gravity.topics.platformHot(profileId,state.id,platform);
   if(ticket===epoch.current) setPlatformHot(previous=>({...previous,[platform]:result}));
  } catch(cause) {
   if(ticket===epoch.current) setPlatformError(cause instanceof Error?cause.message:'暂时没读到这个平台的热点，请重试');
  } finally {
   if(ticket===epoch.current) setPlatformBusy(undefined);
  }
 }
 async function loadHot(refresh=false) {
  if(!state?.direction||hotLoading||platformBusy) return;
  const ticket=epoch.current; setHotLoading(true); setHotError('');
  try {
   const next=await window.gravity.topics.confirm(profileId,state.id,refresh);
   if(ticket===epoch.current) setState(next);
  } catch(cause) {
   if(ticket===epoch.current) setHotError(cause instanceof Error?cause.message:'暂时没获取到热点，请重试');
  } finally {
   if(ticket===epoch.current) setHotLoading(false);
  }
 }
 function refreshHot() {
  if(viewingOther) return selectPlatform(activePlatform,true);
  return loadHot(true);
 }
 const hotBusy=hotLoading||platformBusy===activePlatform;
 return <main className="topic-discovery">
  <header className="topic-discovery-header">
   <div><p className="text-muted-foreground">开始 / 找选题</p><h1>先聊方向，再看平台热点</h1><p>确定方向后会自动获取平台最新热点；过期会自动刷新，也可以随时手动刷新。选一个热点就可以开始制作。</p></div>
   <Button variant="outline" size="sm" onClick={onBack}><ArrowLeft size={15} />返回工作台</Button>
  </header>
  {error&&<div role="alert"><p>{error}</p><Button variant="outline" disabled={!!busy} onClick={()=>void run('正在读取…',async()=>{const ticket=epoch.current;const next=await window.gravity.topics.state(profileId);if(ticket===epoch.current)setState(next);})}>重新读取已保存内容</Button></div>}
  {!state&&!error&&<p role="status">正在读取当前方向…</p>}
  {state&&<>
   <details className="topic-conversation" open={!state.direction||editing} onToggle={e=>{if(state.direction)setEditing(e.currentTarget.open);}}>
    <summary>{state.direction?'查看对话或调整方向':'先说说这次想做什么'}</summary>
    <section className="topic-dialogue" aria-label="选题方向对话">
     {state.messages.map((m,i)=><div key={i} className="topic-message" data-role={m.role}><small>{m.role==='user'?'你':'创作助手'}</small><p>{m.text}</p></div>)}
     <form onSubmit={e=>{e.preventDefault();void run('正在整理搜索方向…',()=>send(message));}}>
      <label htmlFor="topic-message">说说这次想做什么，或修正我的理解</label>
      <Textarea id="topic-message" rows={3} maxLength={2000} value={message} disabled={!!busy} onChange={e=>setMessage(e.target.value)} placeholder="例如：继续做大学生创业内容，重点讲计划书怎么变成路演展示。"/>
      <div className="topic-actions"><Button disabled={!!busy||!!platformBusy||hotLoading||!message.trim()}>发送想法</Button>{state.messages.length===1&&<Button type="button" variant="outline" disabled={!!busy||!!platformBusy||hotLoading} onClick={()=>void run('正在整理已有方向…',()=>send('沿用已经确认的赛道和账号或产品方向，结合我的现有素材，先帮我整理适合看热点的方向范围。'))}>沿用当前方向</Button>}</div>
     </form>
    </section>
   </details>
   {state.direction&&<section className="topic-confirm" aria-label="本次热点方向">
    <div className="topic-confirm-head"><h2>本次热点方向</h2><span>{platformLabel(state.direction.platform)} · 给{state.direction.audience}看</span></div>
    <p className="topic-confirm-summary">{state.direction.summary}</p>
    <details><summary>查看材料条件与搜索词</summary><p>可用材料与条件：{state.direction.resources}</p><p>搜索词：{state.direction.keywords.join('、')}</p><p>搜索词用于寻找线索，最终按主题、受众和素材判断相关性。</p></details>
   </section>}
   {state.direction&&!hotBusy&&<div className="topic-hot-toolbar">
    <div className="topic-platform-switch" role="tablist" aria-label="切换热点平台">
     {(['xiaohongshu','douyin'] as const).map(platform=><button key={platform} type="button" role="tab" aria-selected={activePlatform===platform} className={activePlatform===platform?'is-active':''} disabled={!!busy} onClick={()=>void selectPlatform(platform)}>
      {platformLabel(platform)}<small>{platform===directionPlatform?'当前方向':'临时查看'}</small>
     </button>)}
    </div>
    <Button type="button" size="sm" variant="outline" disabled={!!busy||!!platformBusy} onClick={()=>void refreshHot()}>{viewingOther?`刷新${platformLabel(activePlatform)}热点`:'刷新热点'}</Button>
   </div>}
   {viewingOther&&!hotBusy&&<div className="topic-platform-note" role="status">
    <strong>正在临时查看{platformLabel(activePlatform)}热点</strong>
    <p>当前创作方向仍是{platformLabel(directionPlatform)}；这里只切换热点来源，不改变当前方向和后续制作平台。想改方向请回到对话。</p>
   </div>}
   {hotBusy
    ? <section className="topic-hot-loading" role="status">
       <span className="topic-hot-spinner" aria-hidden="true"/>
       <strong>正在获取{viewingOther?platformLabel(activePlatform):''}热点…</strong>
      </section>
    : <>
       {!!(platformError||hotError)&&<p role="alert" className="topic-notice">{platformError||hotError}<Button type="button" size="sm" variant="ghost" disabled={!!platformBusy} onClick={()=>void refreshHot()}>重试</Button></p>}
       {viewSnapshot&&<p role="status" className="topic-source-line">数据来源：{viewSnapshot.sourceKind==='creator'?'登录态创作中心':'公开话题榜（非登录态）'} · {viewSnapshot.sourceName} · 获取于 {new Date(viewSnapshot.fetchedAt).toLocaleString()}。{viewSnapshot.sourceKind==='public'?'公开榜只代表话题关注度，不代表作品效果。':''}</p>}
       {!!viewRelatedItems.length&&<section className="topic-hot-strip" aria-label="按方向搜索的相关热点">
        <div className="topic-hot-head"><div><p className="text-muted-foreground">{viewingOther?`临时查看 · ${platformLabel(activePlatform)}`:'按你的方向搜索'}</p><h2>{viewingOther?`${platformLabel(activePlatform)}上的相关作品`:'平台上的相关热门作品'}</h2></div><span>{viewRelatedHot!.sourceName} · 点卡片看原作品</span></div>
        <div className="topic-hot-rail">{viewRelatedItems.slice(0,10).map(item=><HotspotCard key={item.id} item={item} platform={viewRelatedHot!.platform} busy={!!busy||!!platformBusy||!!message.trim()} {...(viewingOther?{}:{onCreate:()=>void createHotspotTask(item)})}/>)}</div>
       </section>}
       {hiddenAltRelated&&<p role="status" className="topic-notice">按方向搜索到的{platformLabel(activePlatform)}作品与当前方向不相关，已不展示；可以切换回{platformLabel(directionPlatform)}继续，或修改方向后再搜。</p>}
       {!!viewSnapshot?.items.length&&(()=>{const allHot=viewSnapshot.items;const relevant=allHot.filter(item=>isRelevantHot(item,state));const hot=(!viewingOther&&state.direction)?(showAllHot?allHot:relevant):allHot;return <>
        {!viewingOther&&state.direction&&relevant.length===0&&!viewRelatedHot?.items.length&&!showAllHot&&<div className="topic-hot-empty"><span>本轮榜单没有与你的方向直接相关的热点。可以换一个方向，或看看全网热点。</span><Button type="button" size="sm" variant="ghost" onClick={()=>setShowAllHot(true)}>看看全网热点（可能不相关）</Button></div>}
        {!!hot.length&&<section className="topic-hot-strip" aria-label="热点参考">
         <div className="topic-hot-head"><div><p className="text-muted-foreground">{viewingOther?`临时查看 · ${platformLabel(activePlatform)}`:state.direction?(showAllHot?'全网热点 · 与你的方向不一定相关':'和你相关的热点'):'本轮网络热点'}</p><h2>{viewingOther?`${platformLabel(activePlatform)}上正在热什么`:state.direction?(showAllHot?'这些是全网正在热的':'先看看和你方向相关的热点'):'先看看平台上正在热什么'}</h2></div><div className="topic-hot-head-actions"><span>{viewSnapshot.sourceName} · 点卡片看原热点</span>{!viewingOther&&state.direction&&relevant.length>0&&<Button type="button" size="sm" variant="ghost" onClick={()=>setShowAllHot(v=>!v)}>{showAllHot?'只看相关':'看全网热点'}</Button>}</div></div>
         <div className="topic-hot-rail">{hot.slice(0,8).map(item=><HotspotCard key={item.id} item={item} platform={viewSnapshot.platform} busy={!!busy||!!platformBusy||!!message.trim()} {...(viewingOther?{}:{onCreate:()=>void createHotspotTask(item)})}/>)}</div>
        </section>}
       </>;})()}
       {viewingOther&&platformView&&!viewSnapshot?.items.length&&!viewRelatedHot?.items.length&&<div className="topic-hot-empty"><span>本轮没有读到{platformLabel(activePlatform)}的可核验热点。</span><Button type="button" size="sm" variant="ghost" onClick={()=>void refreshHot()}>重新读取</Button></div>}
       {viewNotices.filter(n=>!n.startsWith("已读取登录态创作中心")).map((n,i)=><p key={i} role="status" className="topic-notice">{n}</p>)}
      </>}

  </>}{busy&&<p role="status" className="topic-busy">{busy}</p>}
 </main>;
}
