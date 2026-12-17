import {useState} from 'react';
import type {Asset,ProductionPreparationView} from '@gravity/core';
import type {RedubLine} from '../../../../../../main/media/voice/redub';
import {Button} from '@/components/ui/button';
import GuidedVideoPlayer from '../guided/GuidedVideoPlayer';
import {useWorkshopMemory} from '../../workspace/tasks/useWorkshopMemory';

export function ProductionVoiceReview({taskId,original,versions,plan,onProceed}:{taskId:string;original:Asset;versions:Asset[];plan?:ProductionPreparationView|null;onProceed?:(path:string)=>void}) {
  const lines=plan?.brief.confirmedSpeech?.length?plan.brief.confirmedSpeech:plan?.script?.speechDrafts??[];
  const [selected,select]=useWorkshopMemory('voice-version:'+original.profileId+':'+original.id);
  const [created,setCreated]=useState<Asset[]>([]);
  const takes=[...new Map([...created,...versions].map(v=>[v.id,v])).values()].filter(v=>v.tags?.includes('voice-original:'+original.id));
  const active=takes.find(v=>v.id===selected)??original;
  const [preview,setPreview]=useState('');
  const shown=[original,...takes].find(v=>v.id===preview)??active;
  function initial(index:number):RedubLine {
    const speech=lines[index],shot=plan?.script?.shots[speech?.shot??0];
    return {kind:speech?.kind==='voiceover'||/助手|旁白/.test(speech?.speaker??'')?'voiceover':'dialogue',
      text:speech?.text??'',referenceText:speech?.text??'',direction:speech?.delivery??'',voice:'Serena',speed:1,
      start:shot?.start??0,end:shot?.end??Math.min(plan?.brief.duration??6,6)};
  }
  const [line,setLine]=useState(()=>initial(0)),[index,setIndex]=useState(0);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const change=<K extends keyof RedubLine>(key:K,value:RedubLine[K])=>setLine(old=>({...old,[key]:value}));
  const [excerpt,setExcerpt]=useState(false);
  async function adopt(){
    setError('');
    if(shown===original||!shown.tags.includes('preview')){select(shown===original?'':shown.id);return;}
    setBusy(true);
    try{
      const adopted=await window.gravity.productionVideo.adoptVoice(taskId,shown.id);
      setCreated(old=>[adopted,...old]);select(adopted.id);setPreview(adopted.id);
    }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  }
  async function generate(){
    setBusy(true);setError('');
    try{
      const take=await window.gravity.productionVideo.redub(taskId,original.id,active.id,line);
      setCreated(old=>[take,...old]);setPreview(take.id);setExcerpt(true);
    }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  }
  return <>
    <GuidedVideoPlayer key={shown.id} taskId={taskId} assetId={shown.id} filePath={shown.filePath!} range={excerpt&&line.end>line.start?{start:Math.max(0,line.start-0.5),end:line.end}:undefined} label={shown===original?'完整片段':'配音版本'}/>
    <details className="production-voice-review"><summary>逐句配音与试听</summary>
      <fieldset disabled={busy}>
        {lines.length>0&&<label>剧本台词<select value={index} onChange={e=>{const i=Number(e.target.value);setIndex(i);setLine(initial(i));}}>{lines.map((s,i)=><option key={i} value={i}>{s.speaker} · {s.text}</option>)}</select></label>}
        <label>声音来源<select value={line.kind} onChange={e=>change('kind',e.target.value as RedubLine['kind'])}><option value="dialogue">角色对白 · CosyVoice 3</option><option value="voiceover">助手或旁白 · Qwen</option></select></label>
        <p>播放原片核对起止秒数。对白会使用原片这段声音作参考，区间内的居中音乐和音效也可能被削弱。</p>
        <label>开始秒数<input type="number" step=".05" min="0" value={line.start} onChange={e=>change('start',e.target.valueAsNumber)}/></label>
        <label>结束秒数<input type="number" step=".05" min="0" value={line.end} onChange={e=>change('end',e.target.valueAsNumber)}/></label>
        {line.kind==='dialogue'?<label>区间内原台词<input maxLength={350} value={line.referenceText} onChange={e=>change('referenceText',e.target.value)}/></label>:
          <label>旁白音色<select value={line.voice} onChange={e=>change('voice',e.target.value as RedubLine['voice'])}><option>Serena</option><option>Ryan</option></select></label>}
        <label>重配台词<textarea maxLength={350} value={line.text} onChange={e=>change('text',e.target.value)}/></label>
        <label>方言与表演要求<input maxLength={350} placeholder="例如：用粤语，报价格时放慢" value={line.direction} onChange={e=>change('direction',e.target.value)}/></label>
        <label>语速倍率<input type="number" min=".75" max="1.35" step=".05" value={line.speed} onChange={e=>change('speed',e.target.valueAsNumber)}/></label>
        <Button disabled={!line.text.trim()||line.end<=line.start} onClick={()=>void generate()}>生成这句的配音候选</Button>
      </fieldset>
      <label><input type="checkbox" checked={excerpt} onChange={e=>setExcerpt(e.target.checked)}/>只试听所选区间</label>
      {busy&&<p role="status">正在本机生成配音并核对成片时长…</p>}
      {error&&<p role="alert">{error}</p>}
      {takes.length>0&&<><label>试听版本<select value={shown.id} onChange={e=>setPreview(e.target.value)}>{[original,...takes].map(a=><option key={a.id} value={a.id}>{a===original?'原声':a.title}{a.id===active.id?'（已采用）':''}</option>)}</select></label>
        <Button disabled={busy||active.id===shown.id} onClick={()=>void adopt()}>{shown===original?'恢复原声':'采用当前配音'}</Button></>}
    </details>
    {onProceed&&<><p>{active===original?'完整片段已保存。':'已采用配音版本。'}下一步核对文案、视频和发布信息，不会自动发布。</p>
      <Button disabled={busy||active.id!==shown.id} onClick={()=>onProceed(active.filePath!)}>核对作品并准备发布</Button></>}
  </>;
}
