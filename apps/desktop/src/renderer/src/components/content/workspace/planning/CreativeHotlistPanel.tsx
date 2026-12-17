import { useEffect, useRef, useState } from 'react';
import { HOT_SOURCES, type CreativeHotSource, type CreativeHotSnapshot, type CreativeHotEvidence, type CreativeKind } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
const labels={heat:'热度值',views:'阅读/播放',likes:'点赞',comments:'评论',collects:'收藏',fans:'作者粉丝'};
export function HotEvidenceView({evidence}:{evidence:CreativeHotEvidence}){
 const {snapshot,item}=evidence;
 return <div><strong>{snapshot.sourceName} · 来源榜第 {item.rank} 位</strong><p>{item.title}</p><p>{item.heatText?'来源热度 '+item.heatText:Object.entries(item.metrics).filter(([,n])=>n!==undefined).map(([k,n])=>`${labels[k as keyof typeof labels]} ${Number(n).toLocaleString('zh-CN')}`).join(' · ')||'来源未提供互动指标'}</p><p>获取于 {new Date(snapshot.fetchedAt).toLocaleString('zh-CN')} · {snapshot.window}</p><p>{item.kind==='topic'?'这是话题趋势依据，不证明参考视频热门。':'这是所选作品的榜单记录，不证明其他作品同样热门。'}</p><p><a href={snapshot.sourceUrl} target="_blank" rel="noreferrer">查看榜单数据来源</a></p></div>;
}
export default function CreativeHotlistPanel({taskId,kind,platform,disabled,onChanged}:{taskId:string;kind:CreativeKind;platform:string;disabled:boolean;onChanged:()=>void}){
 const [source,setSource]=useState<CreativeHotSource>(platform==='douyin'?'douyin-topics':'xiaohongshu-topics');
 const [snapshots,setSnapshots]=useState<CreativeHotSnapshot[]>([]),[selected,setSelected]=useState<CreativeHotEvidence>(),[selectionError,setSelectionError]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[query,setQuery]=useState('');
 const [status,setStatus]=useState({douyin:false,wellbyte:false}),[clientKey,setClientKey]=useState(''),[secret,setSecret]=useState('');
 const mounted=useRef(true),lock=useRef(false);
 const snapshot=snapshots.find(s=>s.source===source),provider=source==='xiaohongshu-notes'?'wellbyte':'douyin';
 const isPublic=source==='douyin-topics'||source==='xiaohongshu-topics';
 const configured=isPublic||status[provider];
 const stale=snapshot?Date.now()>=snapshot.expiresAt:false;
 async function load(){const [state,keys]=await Promise.all([window.gravity.creative.hotState(taskId,kind),window.gravity.creative.hotStatus()]);if(mounted.current){setSnapshots(state.snapshots);setSelected(state.selected);setSelectionError(state.selectionError??'');setStatus(keys);}}
 useEffect(()=>{mounted.current=true;void load().catch(e=>{if(mounted.current)setError(String(e.message??e));});return()=>{mounted.current=false;};},[]);
 async function run(work:()=>Promise<unknown>){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await work();if(mounted.current){await load();onChanged();}}catch(e){if(mounted.current)setError(e instanceof Error?e.message:String(e));}finally{lock.current=false;if(mounted.current)setBusy(false);}}
 if(!['douyin','xiaohongshu'].includes(platform))return null;
 const items=snapshot?.items.filter(item=>!query.trim()||item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))??[];
 return <section className="creative-hotlists" aria-label="真实榜单依据"><h3>先看真实榜单，再决定是否借鉴</h3><p>榜单说明当时的关注度。创作是否适合你，还需要结合主题、真实素材和制作条件。</p>
  <label>数据来源<select value={source} disabled={disabled||busy} onChange={e=>{setSource(e.target.value as CreativeHotSource);setQuery('');setError('');}}>{Object.entries(HOT_SOURCES).filter(([,v])=>v.platform===platform).map(([id,s])=><option key={id} value={id}>{s.name}{(id==='douyin-topics'||id==='xiaohongshu-topics')?' · 公开免密钥':' · 需配置权限'}</option>)}</select></label>
  {!configured&&<p>{source==='xiaohongshu-notes'?'目前没有已验证可直连的免授权小红书作品榜，当前不会请求付费服务。':'官方热门视频榜需申请应用权限；可切换公开话题榜直接查看。'}</p>}
  <label>筛选关键词<Input value={query} maxLength={100} disabled={busy||disabled} onChange={e=>setQuery(e.target.value)} placeholder="例如：做饭、教程、旅行"/></label>
  <Button disabled={disabled||busy||!configured} onClick={()=>void run(async()=>{const next=await window.gravity.creative.hotRefresh(taskId,kind,source,query);if(mounted.current)setSnapshots(old=>[next,...old.filter(s=>s.id!==next.id)]);})}>{busy?'正在读取…':'读取 / 刷新真实榜单'}</Button>
  <p>{source==='xiaohongshu-topics'?'读取四六啦公开转载的话题榜，不代表小红书官方作品榜。关键词仅筛选当前列表。':source==='douyin-topics'?'直接读取抖音公开话题榜，不使用模型生成排名。关键词仅筛选当前榜单，不改写原榜排名。':source==='xiaohongshu-notes'?'仅在配置后手动刷新；请求将发送关键词给 Wellbyte，按服务商规则计费。':'仅在配置后手动刷新；使用抖音应用的官方接口权限。'}</p>
  {error&&<p role="alert">{error}</p>}{selectionError&&<p role="alert">{selectionError}</p>}
  {selected&&<><p>已选为本次创作依据</p><HotEvidenceView evidence={selected}/></>}
  {(selected||selectionError)&&<Button disabled={disabled||busy} variant="outline" onClick={()=>void run(()=>window.gravity.creative.hotSelect(taskId,kind,null))}>取消榜单依据，按普通参考创作</Button>}
  {snapshot&&<><p>获取于 {new Date(snapshot.fetchedAt).toLocaleString('zh-CN')} · {snapshot.items.length} 条 · {stale?'已过期，请刷新':'当前快照'}</p><p>{snapshot.window}</p><p><a href={snapshot.sourceUrl} target="_blank" rel="noreferrer">查看榜单数据来源</a></p>{snapshot.upstreamAt&&<p>来源响应 / 文件更新时间：{new Date(snapshot.upstreamAt).toLocaleString('zh-CN')}（不等于作品发布时间）</p>}
   {items.length===0&&<p>当前榜单没有匹配条目。可以换关键词，不会用搜索结果冒充上榜作品。</p>}
   <ol className="creative-hotlist-results">{items.map(item=><li key={item.id}><div><strong>来源榜第 {item.rank} 位 · {item.title}</strong><p>{item.author?item.author+' · ':''}{item.kind==='topic'?'话题':item.kind==='video'?'视频':item.kind==='image'?'图片':'笔记'}</p><p>{item.heatText?'来源热度 '+item.heatText:Object.entries(item.metrics).filter(([,n])=>n!==undefined).map(([k,n])=>`${labels[k as keyof typeof labels]} ${Number(n).toLocaleString('zh-CN')}`).join(' · ')||'来源未提供互动指标'}</p>{item.publishedAt&&<p>来源记录的发布时间：{item.publishedAt}</p>}<p><a href={item.url} target="_blank" rel="noreferrer">查看原话题或作品</a></p><Button variant="outline" disabled={disabled||busy||stale||(item.kind!=='topic'&&item.kind!=='note'&&item.kind!==kind)} onClick={()=>void run(()=>window.gravity.creative.hotSelect(taskId,kind,snapshot.id,item.id))}>选作{item.kind==='topic'?'选题趋势':'作品参考'}依据</Button></div></li>)}</ol>
   <p>选择或更换后，重新准备制作方案。已有方案保留生成时的榜单记录。</p>
  </>}
  {!isPublic&&<details><summary>配置数据源权限（可选）</summary><p>{provider==='douyin'?'需要已开通 data.external.billboard_hot_video 权限的应用。':'这是第三方数据服务，不是小红书官方开放接口。没有账号可以暂不配置。'} 凭据由系统加密保存，保存本身不发起榜单请求。</p>{provider==='douyin'&&<label>Client Key<Input autoComplete="off" value={clientKey} onChange={e=>setClientKey(e.target.value)}/></label>}<label>{provider==='douyin'?'Client Secret':'Wellbyte API Key'}<Input type="password" autoComplete="new-password" value={secret} onChange={e=>setSecret(e.target.value)}/></label><Button disabled={disabled||busy||!secret.trim()||provider==='douyin'&&!clientKey.trim()} onClick={()=>void run(async()=>{await window.gravity.creative.hotCredentials(provider,{clientKey,secret});setSecret('');setClientKey('');})}>加密保存凭据</Button>{status[provider]&&<Button variant="outline" disabled={disabled||busy} onClick={()=>void run(()=>window.gravity.creative.hotCredentials(provider,null))}>移除凭据</Button>}</details>}
 </section>;
}
