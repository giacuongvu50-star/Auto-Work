import {useEffect,useState} from 'react';
import type {CreativeWork} from '../../../../shared/creativeWorkspace';
import {Button} from '../ui/button';

/** 旧版存档只读展示，仍使用原来的账号和档案隔离。 */
export default function LegacyCreativeArchive({profileId,query}:{profileId:string;query:string}) {
 const [works,setWorks]=useState<CreativeWork[]>([]),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 const [selected,setSelected]=useState(''),[version,setVersion]=useState('');
 useEffect(()=>{let alive=true;setWorks([]);setSelected('');setError('');
  if(!profileId || profileId==='no-profile' || profileId==='default') return ()=>{alive=false;};
  const api=window.gravity.creativeWorkspace;
  if(api?.list)void api.list(profileId).then(rows=>{if(alive)setWorks(rows);}).catch((err:unknown)=>{
    if(!alive) return;
    const msg = err instanceof Error ? err.message : String(err ?? '');
    if (msg.includes('工作空间')) return;
    setError('旧版存档暂时未能读取，请重试。');
  });
  return()=>{alive=false;};
 },[profileId,retry]);
 const matching=works.filter(work=>[work.title,...work.versions.map(v=>v.body)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const work=matching.find(w=>w.id===selected),revision=work?.versions.find(v=>v.id===version)??work?.versions.at(-1);
 if(!matching.length&&!error)return null;
 return <section className="space-y-3 mb-6" aria-label="旧版创作存档"><h3 className="font-semibold">此前保存的创作</h3><p className="text-sm text-muted-foreground">旧版内容仍保留在这里，可以查看和复制。</p>
 {error&&<p role="alert">{error}<Button variant="ghost" onClick={()=>setRetry(n=>n+1)}>重试</Button></p>}
 <div className="grid gap-2 sm:grid-cols-2">{matching.map(w=><Button key={w.id} variant="outline" className="h-auto whitespace-normal justify-start text-left" aria-pressed={selected===w.id} onClick={()=>{setSelected(w.id);setVersion('');}}>{w.title}</Button>)}</div>
 {work&&<article className="rounded-xl border p-4 space-y-3"><h4 className="font-semibold">{work.title}</h4>{work.versions.length>1&&<label>保存版本<select className="ml-2 border rounded p-1" value={revision?.id??''} onChange={e=>setVersion(e.target.value)}>{work.versions.map((v,i)=><option key={v.id} value={v.id}>版本 {i+1} · {v.title}</option>)}</select></label>}
 <p className="selectable whitespace-pre-wrap">{revision?.body??work.messages.filter(m=>m.role==='assistant').at(-1)?.content??'这条存档还没有生成内容。'}</p>
 {revision&&<Button variant="outline" onClick={()=>void navigator.clipboard.writeText(revision.body).catch(()=>setError('复制未完成，请选择文字后复制。'))}>复制内容</Button>}
 {work.media.filter(m=>m.state==='succeeded').map((m,i)=><Button key={m.id} variant="outline" onClick={()=>void window.gravity.creativeWorkspace.openMedia(profileId,work.id,m.id).catch(()=>setError('文件暂时无法打开，请确认原文件仍在本机。'))}>打开{m.kind==='image'?'图片':'视频'} {i+1}</Button>)}
 </article>}
 </section>;
}
