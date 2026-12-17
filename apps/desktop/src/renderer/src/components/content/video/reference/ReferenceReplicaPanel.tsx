import { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, Check, Film, Headphones, Lightbulb, Pencil, RefreshCw } from 'lucide-react';
import { DEFAULT_REPLICA_OPTIONS, REPLICA_KEEP, type Asset, type PlanTask, type ReplicaOptions, type ReplicaPlan } from '@gravity/core';
import type { ReplicaState } from '../../../../../../main/media/reference/referenceReplica';
import { Button } from '@/components/ui/button';
import { referenceError } from '@/lib/referenceError';
import ReplicaCutList from './ReplicaCutList';
import ReplicaCutEditor from './ReplicaCutEditor';
import ReplicaCompare from './ReplicaCompare';
import OpenInPlayer from '../../generation/OpenInPlayer';
import './reference-replica.css';
const keepNames={look:'构图与色调',camera:'运镜',action:'动作',rhythm:'剪辑节奏'};
const aspectNames={picture:'画面',action:'动作',camera:'镜头',audio:'声音'};
export default function ReferenceReplicaPanel({task,references,disabled=false}:{task:PlanTask;references:Asset[];disabled?:boolean}) {
  const [state,setState]=useState<ReplicaState>(),[draft,setDraft]=useState<ReplicaPlan>(),[index,setIndex]=useState(0);
  const [options,setOptions]=useState<ReplicaOptions>({...DEFAULT_REPLICA_OPTIONS}),[referenceId,setReferenceId]=useState(''),[materials,setMaterials]=useState<Asset[]>([]);
  const [configuration,setConfiguration]=useState<Awaited<ReturnType<typeof window.gravity.replica.configuration>>>();
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[viewed,setViewed]=useState(false);
  const alive=useRef(true),lock=useRef(false),edited=useRef(false);
  const cutHeading=useRef<HTMLHeadingElement>(null);
  const [cutEditor,setCutEditor]=useState<string>();
  const plan=state?.plan,shot=draft?.shots[index],out=state?.outputs.find(o=>o.shotId===shot?.id),review=state?.reviews.find(r=>r.outputId===out?.id);
  const seconds=shot?Math.max(4,Math.ceil(shot.end-shot.start)):0;
  const [quote,setQuote]=useState<{remaining:number;enforced:boolean}|null>();
  const [quoteRevision,refreshQuote]=useState(0);
  useEffect(()=>{
    let live=true;
    setQuote(undefined);
    if(options.mode==='rebuild'&&seconds&&window.gravity.quota?.get){
      window.gravity.quota.get('video')
        .then(value=>{if(live)setQuote(value);}).catch(()=>{if(live)setQuote(null);});
    }
    return ()=>{live=false;};
  },[task.id,options.mode,seconds,quoteRevision,state?.jobs.length]);
  const shortfall=!!quote?.enforced&&quote.remaining<1;
  const matching=state?.jobs.filter(j=>j.pages[0]?.input.replicaShotId===shot?.id&&(!out||j.pages[0]?.input.replicaShotKey===out.shotKey)),job=matching?.at(-1);
  const active=!!state?.jobs.some(j=>['queued','running'].includes(j.state)||j.pages.some(p=>p.state==='running'));
  const dirty=!!plan&&!!draft&&JSON.stringify({options,continuity:draft.continuity,shots:draft.shots})!==JSON.stringify({options:plan.options,continuity:plan.continuity,shots:plan.shots});
  const cutKey = plan && shot ? plan.id+':'+shot.id : '';
  const calibrating = cutEditor === cutKey;
  const blocked=disabled||busy||active,produceBlocked=blocked||dirty||state?.stale||calibrating;
  async function reload(reset=false){const next=await window.gravity.replica.state(task.id);if(!alive.current)return;setState(next);if(next.plan&&(reset||!edited.current)){setDraft(next.plan);setOptions(next.plan.options);setReferenceId(next.plan.referenceId);edited.current=false;}}
  useEffect(()=>{alive.current=true;Promise.all([window.gravity.replica.configuration(),window.gravity.creative.state(task.id,'video'),reload(true)]).then(([config,creative])=>{if(alive.current){setConfiguration(config);setMaterials(creative.materials.filter(a=>a.type==='image'&&a.filePath));}}).catch(e=>{if(alive.current)setError(referenceError(e));});return()=>{alive.current=false;};},[task.id]);
  useEffect(()=>{if(!referenceId&&references[0])setReferenceId(references[0].id);},[references,referenceId]);
  useEffect(()=>{const timer=setInterval(()=>{if(active||lock.current)void reload().catch(e=>{if(alive.current)setError(referenceError(e));});},3000);return()=>clearInterval(timer);},[active,task.id]);
  useEffect(()=>setViewed(false),[out?.id,index]);
  async function run(action:()=>Promise<unknown>,reset=false){if(lock.current||disabled)return;lock.current=true;setBusy(true);setError('');setNotice('');try{await action();if(alive.current)await reload(reset);}catch(e){if(alive.current)setError(referenceError(e));}finally{lock.current=false;if(alive.current)setBusy(false);}}
  function patchOptions(p:Partial<ReplicaOptions>){edited.current=true;setOptions(o=>({...o,...p}));}
  function patchTarget(field:keyof NonNullable<typeof shot>['target'],value:string){edited.current=true;setDraft(p=>p?{...p,shots:p.shots.map((s,i)=>i===index?{...s,target:{...s.target,[field]:value}}:s)}:p);}
  const fullReferences=references.filter(a=>a.filePath&&a.taskId===task.id&&a.type==='video');
  const planIsCurrent=plan?.referenceId===referenceId;
  return <section className="reference-replica" aria-label="按参考复刻" aria-busy={busy}>
    <header className="replica-header"><div><h3><Film size={21}/>按参考复刻</h3><p>先定保留什么，再逐镜头制作和对照。</p></div><Button variant="ghost" disabled={blocked} onClick={()=>void run(async()=>{setConfiguration(await window.gravity.replica.configuration());await reload(!dirty);})}><RefreshCw size={16}/>重新载入</Button></header>
    {!fullReferences.length?<p>先在上方导入或录制完整视频。只有截图时，无法核对声音和连续动作。</p>:<>
    <details className="replica-choices" open={!plan||!planIsCurrent}><summary>保留与替换 · {options.mode==='edit'?'保留原画面':'换成我的内容'}</summary><fieldset disabled={blocked} className="replica-setup"><legend>这次怎么复刻</legend>
      <label>参考视频<select value={referenceId} onChange={e=>{setReferenceId(e.target.value);setNotice('切换参考后，请重新拆解；旧制作单仍保留。');}}>{fullReferences.map(a=><option key={a.id} value={a.id}>{a.title}</option>)}</select></label>
      <div className="replica-mode">{([{value:'rebuild',title:'换成我的内容',detail:'按原片镜头重建，可换主体和场景。'},{value:'edit',title:'保留原画面',detail:'直接剪辑原片，只改字幕和声音。'}] as const).map(m=><button type="button" key={m.value} aria-pressed={options.mode===m.value} onClick={()=>patchOptions({mode:m.value,...(m.value==='edit'?{subject:'',scene:'',referenceImageIds:[],...(options.audio==='generated'?{audio:'original' as const}:{})}:{})})}><strong>{m.title}</strong><span>{m.detail}</span>{options.mode===m.value&&<Check size={17}/>}</button>)}</div>
      {options.mode==='rebuild'&&<><div className="replica-keep"><span><Check size={16}/>保留</span>{REPLICA_KEEP.filter(k=>k!=='rhythm').map(k=><label key={k}><input type="checkbox" checked={options.keep.includes(k)} onChange={e=>patchOptions({keep:e.target.checked?[...options.keep,k]:options.keep.filter(v=>v!==k)})}/>{keepNames[k]}</label>)}<span>每镜沿用已确认的切点</span></div><div className="replica-fields"><label><ArrowRightLeft size={16}/>主体换成<input maxLength={600} value={options.subject} onChange={e=>patchOptions({subject:e.target.value})} placeholder="例如：我的咖啡产品；留空沿用镜头描述"/></label><label>场景换成<input maxLength={600} value={options.scene} onChange={e=>patchOptions({scene:e.target.value})} placeholder="例如：自己的工作室"/></label></div>
      <Button variant="outline" disabled={blocked} onClick={()=>void run(async()=>{await window.gravity.creative.importOwn(task.id,'video');const latest=await window.gravity.creative.state(task.id,'video');if(alive.current)setMaterials(latest.materials.filter(a=>a.type==='image'&&a.filePath));})}>添加自己的产品或人物图片</Button>
      {!!materials.length&&<details><summary>使用自己的图片固定主体外观 · 最多两张</summary><div className="replica-materials">{materials.map(a=><label key={a.id}><input type="checkbox" checked={options.referenceImageIds.includes(a.id)} disabled={!options.referenceImageIds.includes(a.id)&&options.referenceImageIds.length>=2} onChange={e=>patchOptions({referenceImageIds:e.target.checked?[...options.referenceImageIds,a.id]:options.referenceImageIds.filter(id=>id!==a.id)})}/>{a.title}</label>)}</div></details>}</>}
      <div className="replica-fields"><label><Headphones size={16}/>声音<select value={options.audio} onChange={e=>patchOptions({audio:e.target.value as ReplicaOptions['audio']})}><option value="original">保留原片音轨</option>{options.mode==='rebuild'&&<option value="generated">由模型重新生成声音</option>}<option value="narration">按我的文案重新配音</option><option value="mute">静音</option></select></label><label>画幅<select value={options.aspect} onChange={e=>patchOptions({aspect:e.target.value as ReplicaOptions['aspect']})}><option value="9:16">竖屏 9:16</option><option value="16:9">横屏 16:9</option></select></label>{options.audio==='narration'&&<label>配音<select value={options.voice} onChange={e=>patchOptions({voice:e.target.value as ReplicaOptions['voice']})}><option value="female">女声</option><option value="male">男声</option></select></label>}</div>
    </fieldset></details>
    {(!plan||!planIsCurrent||state?.stale)&&<div className="replica-analysis"><div className="replica-actions"><Button disabled={blocked||!referenceId||!configuration?.available} onClick={()=>void run(async()=>{await window.gravity.replica.plan(task.id,referenceId,options,false);setIndex(0);},true)}>分析声音与动作，生成制作单</Button><Button variant="outline" disabled={blocked||!referenceId} onClick={()=>void run(async()=>{await window.gravity.replica.plan(task.id,referenceId,options,true);setIndex(0);},true)}>先建手动制作单</Button></div><p>分析会上传参考视频，整理画面、动作与声音；此步不生成视频。支持 2 分钟以内的视频，快速动作仍需播放核对。</p></div>}
    {configuration&&!configuration.available&&<p role="status">{configuration.message||'音视频分析服务暂不可用，请稍后再试。'} 可先建手动制作单。</p>}
    {plan&&draft&&shot&&planIsCurrent&&<>
      <details><summary>重新拆解这条参考</summary><p>成功后另存新版制作单；已有成果仍保留。</p><Button disabled={blocked||!configuration?.available} onClick={()=>void run(async()=>{await window.gravity.replica.plan(task.id,referenceId,options,false);setIndex(0);},true)}>重新分析声音与动作</Button></details>
      <div className="replica-summary"><Lightbulb size={20}/><p>{plan.summary}</p><span>{plan.analysis.kind==='manual'?'手动制作单 · 尚未分析':'音视频已分析'}</span>{!state?.stale && <Button size="sm" variant="outline" disabled={blocked||dirty} onClick={()=>void run(()=>window.gravity.replica.handoffCanvas(task.id,plan.id,true))}>一键铺入创作画布并自动生成</Button>}</div>
      {plan.shots.length>1 && !state?.stale && <ReplicaCutList plan={plan} disabled={blocked} onSelect={i=>{
        setIndex(i);
        setCutEditor(plan.id+':'+plan.shots[i]!.id);
        requestAnimationFrame(()=>cutHeading.current?.focus());
      }}/>}
      <div className="replica-workspace"><nav aria-label="复刻镜头列表">{draft.shots.map((s,i)=>{const o=state?.outputs.find(o=>o.shotId===s.id),ok=o&&state?.accepted.includes(o.id);return <button type="button" key={s.id} aria-current={i===index?'step':undefined} onClick={()=>setIndex(i)}><span>{i+1}. {s.title}</span><small>{s.start.toFixed(2)}–{s.end.toFixed(2)} 秒 · {ok?'已确认':o?'待对照':'待制作'}</small></button>;})}</nav>
      <div className="replica-editor"><h4 ref={cutHeading} tabIndex={-1}>镜头 {index+1} · {shot.title}</h4>
        {draft.shots[index+1] && <Button variant="outline" disabled={blocked||state?.stale} aria-expanded={calibrating} onClick={()=>setCutEditor(calibrating?undefined:cutKey)}>校准镜头 {index+1} 与 {index+2} 的切点 · {shot.end.toFixed(2)} 秒</Button>}
        {calibrating && draft.shots[index+1] ? <ReplicaCutEditor key={cutEditor} taskId={task.id} referenceId={plan.referenceId} left={shot} right={draft.shots[index+1]!} disabled={!!(blocked||state?.stale)} onCancel={()=>setCutEditor(undefined)} onSave={time=>void run(async()=>{
          const cuts=draft.shots.slice(0,-1).map((s,i)=>i===index?time:s.end);
          await window.gravity.replica.revise(task.id,plan.id,{options,continuity:draft.continuity,shots:draft.shots,cuts});
          setCutEditor(undefined);
          setNotice('切点已保存，相邻两个镜头的制作时间已更新。');
        },true)}/> : <ReplicaCompare key={`${shot.id}:${out?.id??''}`} taskId={task.id} referenceId={plan.referenceId} outputId={out?.id} start={shot.start} end={shot.end} onViewed={()=>setViewed(true)}/>}
        <details className="replica-evidence"><summary>原片依据 · 画面、动作和声音</summary>{Object.entries(shot.observed).filter(([,v])=>v).map(([k,v])=><p key={k}><strong>{{picture:'画面',action:'动作',camera:'运镜',speech:'对白',sound:'声音',uncertainty:'待核对'}[k]}</strong>{v}</p>)}</details>
        <fieldset disabled={blocked}><legend><Pencil size={17}/>这个镜头怎么改</legend><label>画面内容<textarea rows={2} maxLength={1000} value={shot.target.picture} disabled={options.mode==='edit'||blocked} onChange={e=>patchTarget('picture',e.target.value)}/></label>
          {options.mode==='rebuild'&&<div className="replica-fields"><label>动作起止<textarea rows={2} maxLength={1000} value={shot.target.action} onChange={e=>patchTarget('action',e.target.value)}/></label><label>镜头怎么移动<textarea rows={2} maxLength={600} value={shot.target.camera} onChange={e=>patchTarget('camera',e.target.value)}/></label></div>}
          <div className="replica-fields"><label>后期字幕<input maxLength={200} value={shot.target.subtitle} onChange={e=>patchTarget('subtitle',e.target.value)} placeholder="留空不添加；不会自动去除原片已有字幕"/></label>{['narration','generated'].includes(options.audio)&&<label>要说的话<textarea rows={2} maxLength={1000} value={shot.target.dialogue} onChange={e=>patchTarget('dialogue',e.target.value)}/></label>}</div>
          {options.audio==='generated'&&<label>音乐、环境声与音效<input maxLength={600} value={shot.target.sound} onChange={e=>patchTarget('sound',e.target.value)}/></label>}
          <details><summary>跨镜头统一要求</summary><textarea aria-label="跨镜头统一要求" rows={2} maxLength={1200} value={draft.continuity} onChange={e=>{edited.current=true;setDraft({...draft,continuity:e.target.value});}}/></details>
          {dirty&&!calibrating&&<div className="replica-actions"><Button onClick={()=>void run(()=>window.gravity.replica.revise(task.id,plan.id,{options,continuity:draft.continuity,shots:draft.shots}),true)}>保存修改</Button><span>对应镜头需重新制作与核对，其他镜头保留。</span></div>}
        </fieldset>
        {options.mode==='rebuild'&&<p className="replica-note">本镜生成 {Math.max(4,Math.ceil(shot.end-shot.start))} 秒，后期调整到 {(shot.end-shot.start).toFixed(2)} 秒。参考片段{options.referenceImageIds.length?'和自己的图片':''}使用 H3 Lite · 480p。{quote?(quote.enforced?`Gravity 今日剩余 ${quote.remaining} 次视频额度。`:'按当前 Gravity 工作空间的生成权限执行。'):quote===null?'Gravity 额度暂未读取。':'正在读取 Gravity 额度…'}<Button variant="link" size="sm" onClick={()=>refreshQuote(n=>n+1)}>刷新额度</Button></p>}
        <div className="replica-actions">
          {options.mode==='edit'?<Button disabled={produceBlocked} onClick={()=>void run(()=>window.gravity.replica.render(task.id,plan.id,shot.id))}>{out?'读取已制作镜头':'制作这个镜头'}</Button>:<>
          {!out&&!job&&<Button disabled={produceBlocked||shortfall||!configuration?.generationConfigured} onClick={()=>void run(()=>window.gravity.replica.generate(task.id,plan.id,shot.id))}>先生成这个镜头</Button>}
          {job?.pages[0]?.state==='succeeded'&&job.id!==out?.jobId&&<Button disabled={produceBlocked} onClick={()=>void run(()=>window.gravity.replica.render(task.id,plan.id,shot.id))}>处理声音与字幕，准备对照</Button>}
          {job&&['paused','interrupted','failed'].includes(job.state)&&job.pages[0]?.state!=='succeeded'&&<Button disabled={produceBlocked} onClick={()=>void run(()=>window.gravity.replica.resume(task.id,plan.id,job.id))}>恢复这个镜头</Button>}
          {job&&['paused','interrupted','failed'].includes(job.state)&&!job.pages[0]?.input.videoProviderTaskId&&<Button variant="outline" disabled={produceBlocked} onClick={()=>void run(()=>window.gravity.replica.resume(task.id,plan.id,job.id,true))}>已核对未提交，重新生成</Button>}
          {out&&<Button variant="outline" disabled={produceBlocked||shortfall} onClick={()=>void run(()=>window.gravity.replica.generate(task.id,plan.id,shot.id,out.id))}>只重做这个镜头</Button>}
          {!configuration?.generationConfigured&&<span>生成镜头前，请在设置中配置 MiniMax。</span>}</>}
        </div>
        {job?.message&&<p role="status">{job.message}</p>}
        {out&&<section className="replica-verdict"><h4>对照后，决定是否保留</h4><div className="replica-actions"><Button variant="outline" disabled={produceBlocked||!configuration?.available} onClick={()=>void run(()=>window.gravity.replica.review(task.id,plan.id,shot.id,out.id))}>分析这个镜头的差异</Button><Button disabled={produceBlocked||!viewed||state?.accepted.includes(out.id)} onClick={()=>void run(()=>window.gravity.replica.judge(task.id,plan.id,shot.id,out.id,true))}><Check size={17}/>{state?.accepted.includes(out.id)?'这个镜头已确认':'看过了，保留这个镜头'}</Button>{state?.accepted.includes(out.id)&&<Button variant="ghost" disabled={produceBlocked} onClick={()=>void run(()=>window.gravity.replica.judge(task.id,plan.id,shot.id,out.id,false))}>撤回确认</Button>}</div><p>播放对照后确认；自动分析只提供线索。</p>
          {review&&<ul>{review.items.map(item=><li key={item.aspect} data-verdict={item.verdict}><strong>{item.verdict==='close'?'✓':item.verdict==='different'?'↔':'?'} {aspectNames[item.aspect]} · {item.time.toFixed(1)} 秒</strong><p>{item.evidence}</p>{item.suggestion&&<p>{item.suggestion}</p>}</li>)}</ul>}
        </section>}
      </div></div>
      <footer className="replica-footer"><span>已确认 {state?.accepted.length??0} / {plan.shots.length} 个镜头</span><Button disabled={produceBlocked||state?.accepted.length!==plan.shots.length} onClick={()=>void run(()=>window.gravity.replica.compose(task.id,plan.id))}>合成并保存完整视频</Button><p>合成不再次生成镜头；保存到当前任务，不会发布。</p>{state?.finished?.filePath&&<OpenInPlayer filePath={state.finished.filePath} label="查看已保存成片"/>}</footer>
    </>}
    </>}
    {busy&&<p role="status">{state?.progress||'正在处理这一步，已有成果会保留…'}</p>}{notice&&<p role="status">{notice}</p>}{state?.stale&&<p role="alert">任务或参考已改变，请重新拆解制作单。</p>}{error&&<p role="alert" className="replica-error">{error}</p>}
  </section>;
}
