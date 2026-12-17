'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { publishWorkflow } from '@/lib/admin/vedmaxActions';
import {DRAFT_PREFIX,DRAFT_TTL} from '@/lib/admin/drafts';
import { defaultLayout, parseWorkflow, ratios, type Workflow, type Input } from '../../../../packages/core/src/admin/vedmaxWorkflow';
import {defaults,pipelineIssue} from '../../../../packages/core/src/admin/vedmaxPipeline';
import {LogIn, TextCursorInput, Images, Clapperboard, PackageCheck, Image as ImageIcon, Video, Undo2, Upload, Settings2} from 'lucide-react';
import AdminReauthDialog from './AdminReauthDialog';
import ContentProductionFlow from './ContentProductionFlow';
import PipelinePanel from './PipelinePanel';
import NodePreview from './NodePreview';
import GenerationRules from './GenerationRules';
import styles from './VedmaxGraph.module.css';

const titles = {raw:'创作输入', prepared:'提示词组装', references:'参考素材映射', shots:'分镜编排', delivery:'结果交付', image:'图片生成', video:'分镜生成'};
type Node = keyof typeof titles;
type Point = {x:number;y:number};
const icons = {raw:LogIn, prepared:TextCursorInput, references:Images, shots:Clapperboard, delivery:PackageCheck, image:ImageIcon, video:Video};
type Wire = {from:Node; to:Node; kind:'flow'|'media'|'prompt'; start:number; end:number};
const fixedWires:Wire[] = [
  {from:'raw',to:'prepared',kind:'flow',start:12,end:0},
  {from:'raw',to:'references',kind:'flow',start:12,end:0},
  {from:'references',to:'image',kind:'media',start:0,end:12},
  {from:'references',to:'shots',kind:'media',start:0,end:0},
  {from:'shots',to:'video',kind:'media',start:0,end:12},
  {from:'image',to:'delivery',kind:'flow',start:0,end:-12},
  {from:'video',to:'delivery',kind:'flow',start:0,end:12},
];
const promptOffset = (id:Input) => id==='raw' ? -12 : 0;
function curve(from:Point,to:Point) {
  const bend=Math.max(28,Math.min(105,Math.abs(to.x-from.x)*0.48));
  return `M ${from.x} ${from.y} C ${from.x+bend} ${from.y}, ${to.x-bend} ${to.y}, ${to.x} ${to.y}`;
}
function effectiveSettings(graph:Workflow) {
  return JSON.stringify({
    whitespace:graph.whitespace, audio:graph.audio,
    pipeline:{...defaults,...graph.pipeline},layout:graph.layout??defaultLayout,
    image:{...graph.image,rules:graph.image.rules??[]},video:{...graph.video,rules:graph.video.rules??[]},
  });
}
export default function VedmaxGraph({published,draftScope}:{draftScope?:string;published:{revision:number;graph:Workflow}}) {
  const [ready,setReady] = useState(false);
  const [opened]=useState(published);
  const [draftRevision,setDraftRevision]=useState(published.revision);
  const storageKey=draftScope ? DRAFT_PREFIX+draftScope+':vedmax-workflow' : undefined;
  const [draft,setDraft] = useState(published.graph);
  const [baseline,setBaseline] = useState(published);
  const [verification,setVerification] = useState<'signed_out'|'reauth'|null>(null);
  const [selected,select] = useState<Node>('image');
  const layout = draft.layout ?? defaultLayout;
  const [tip,setTip] = useState<Point | null>(null);
  const cable = useRef<{source:Input;pointer:number;x:number;y:number;moved:boolean} | null>(null);
  const skipClick = useRef(false);
  const [source,connect] = useState<Input | null>(null);
  const [message,report] = useState('');
  const [busy,start] = useTransition();
  const inspector = useRef<HTMLElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{id:Node;dx:number;dy:number} | null>(null);
  const dirty = effectiveSettings(draft) !== effectiveSettings(baseline.graph);
  useEffect(()=>{
    if(storageKey){
      try {
        const raw=sessionStorage.getItem(storageKey);
        if(raw){
          const saved=JSON.parse(raw);
          if(Number.isSafeInteger(saved.revision) && saved.revision>=0 && Number.isFinite(saved.at) &&
             saved.at<=Date.now() && Date.now()-saved.at<=DRAFT_TTL){
            const restored=parseWorkflow(saved.graph,'draft');
            if(effectiveSettings(restored)!==effectiveSettings(opened.graph)){
              setDraft(restored);setDraftRevision(saved.revision);
              if(Object.hasOwn(titles,saved.node))select(saved.node);
              report('已恢复此标签页的未发布修改。');
            }
          }
        }
      } catch {report('无法恢复此标签页的工作流草稿。');}
    }
    setReady(true);
  },[storageKey,opened]);
  useEffect(()=>{
    if(!ready || !storageKey)return;
    try {
      if(dirty)sessionStorage.setItem(storageKey,JSON.stringify({revision:draftRevision,at:Date.now(),graph:draft,node:selected}));
      else sessionStorage.removeItem(storageKey);
    } catch {report('浏览器无法保存本地草稿，刷新前请先处理当前修改。');}
  },[ready,storageKey,dirty,draftRevision,draft,selected]);
  const staleDraft=dirty && draftRevision!==baseline.revision;
  const issue=pipelineIssue(draft.pipeline??defaults);
  const incomplete = [...(draft.image.rules ?? []),...(draft.video.rules ?? [])].some(rule=>!rule.text.trim());
  const isBranch = selected === 'image' || selected === 'video';
  function wire(target:'image'|'video', input:Input) {
    setDraft({...draft,[target]:{...draft[target],input}});
    connect(null); select(target); report('已更新草稿连线');
  }
  const wires: Wire[] = [...fixedWires,...(['image','video'] as const).map(to=>({
    from:draft[to].input,to,kind:'prompt' as const,start:promptOffset(draft[to].input),end:-12,
  }))];
  const socket = (id:Node,output:boolean,offset:number) => ({
    x:layout[id].x*10+(output?70:-70),y:layout[id].y*4+offset,
  });
  function publish() {
    if (!dirty && baseline.revision>0) {report('当前配置已经发布，无需重复提交。');return;}
    start(async () => {
      try {
        const result=await publishWorkflow(baseline.revision,draft);
        if(result==='reauth'||result==='signed_out'){setVerification(result);return;}
        if(!result){report('已有新版本，请刷新后重新编辑。');return;}
        setDraftRevision(baseline.revision+1);
        setBaseline({revision:baseline.revision+1,graph:draft});
        report('工作流已发布。');
      } catch {report('发布未确认，请刷新核对版本。');}
    });
  }
  function discard() {
    setDraftRevision(baseline.revision);setDraft(baseline.graph);connect(null);setTip(null);
    report(dirty?'已撤销本次草稿修改。':'当前没有待撤销的修改。');
  }
  return <>
    <ContentProductionFlow onConfigure={node=>{select(node);inspector.current?.focus();}}/>
    <div className="production-heading"><div><h2>Vedmax 生成规则</h2><p>发布后，新建任务使用新版。已有任务继续使用创建时的版本。</p></div></div>
    <fieldset disabled={!ready||busy} aria-busy={!ready||busy} className={styles.graph} aria-label="Vedmax 工作流编辑器">
    <div className={styles.toolbar}>
      <div className={styles.version}><strong>{baseline.revision?'已发布 v'+baseline.revision:'初始工作流'}</strong>
        <span data-dirty={dirty}>{dirty?'有未发布修改':baseline.revision?'与已发布版本一致':'尚未发布'}</span></div>
      <div className={styles.actions}><button type="button" className="production-button" onClick={discard}><Undo2 size={16}/>撤销修改</button>
      <button type="button" className="production-button primary" disabled={staleDraft || incomplete || Boolean(issue)} onClick={publish}><Upload size={16}/>{!ready?'加载中…':busy?'发布中…':'发布工作流'}</button></div></div>
    <div className={styles.notice} role="status" aria-live="polite">{message}</div>
    {verification && <AdminReauthDialog workflow signedOut={verification==='signed_out'} onCancel={()=>{setVerification(null);report('已取消发布，草稿已保留。');}} onVerified={()=>{setVerification(null);publish();}}/>}
    {staleDraft && <p role="alert" className={styles.hint}>草稿基于 v{draftRevision}，当前已发布 v{baseline.revision}。请核对并复制需要保留的修改，再点「撤销修改」载入当前版本。</p>}
    {issue && <p role="alert" className={styles.hint}>{issue}</p>}
    {incomplete && <p className={styles.hint}>请填写或移除空白的生成要求后再发布。</p>}
    <div className={styles.legend} aria-label="连线图例"><span data-kind="prompt">提示词</span><span data-kind="media">参考素材</span><span data-kind="flow">流程</span></div>
    <div className={styles.scroll}><div className={styles.board} ref={board} data-wiring={source!==null} aria-label="工作流节点与连线">
      <svg className={styles.lines} viewBox="0 0 1000 400" preserveAspectRatio="none" aria-hidden="true">
        {wires.map(({from,to,kind,start,end})=><path key={from+'-'+to} data-kind={kind} data-active={selected===from||selected===to}
          d={curve(socket(from,true,start),socket(to,false,end))}/>)}
        {tip && source && <path className={styles.preview} d={curve(socket(source,true,promptOffset(source)),tip)}/>}
      </svg>
      {(Object.keys(titles) as Node[]).map(id=>{const Icon=icons[id];return <div key={id} className={styles.node} data-selected={selected===id} style={{left:layout[id].x+'%',top:layout[id].y+'%'}}
          onPointerDown={e=>{
            if(!e.isPrimary || e.button!==0 || (e.target as Element).closest('[data-port]'))return;
            const rect=board.current!.getBoundingClientRect();
            select(id);
            drag.current={id,dx:(e.clientX-rect.left)*100/rect.width-layout[id].x,dy:(e.clientY-rect.top)*100/rect.height-layout[id].y};
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={e=>{
            const hold=drag.current;
            if(!hold||hold.id!==id||!e.currentTarget.hasPointerCapture(e.pointerId))return;
            const rect=board.current!.getBoundingClientRect();
            const x=Math.max(11,Math.min(89,(e.clientX-rect.left)*100/rect.width-hold.dx));
            const y=Math.max(15,Math.min(85,(e.clientY-rect.top)*100/rect.height-hold.dy));
            setDraft(prev=>({...prev,layout:{...(prev.layout??defaultLayout),[id]:{x,y}}}));
          }} onLostPointerCapture={()=>{drag.current=null;}}>
        {fixedWires.filter(w=>w.to===id).map(w=><i aria-hidden="true" key={w.from} className={styles.socket} data-kind={w.kind} style={{left:0,top:`calc(50% + ${w.end}px)`}}/>)}
        {fixedWires.some(w=>w.from===id) && <i aria-hidden="true" className={styles.socket} data-kind={fixedWires.find(w=>w.from===id)!.kind} style={{left:'100%',top:`calc(50% + ${id==='raw'?12:0}px)`}}/>}
        <button type="button" className={styles.title} aria-pressed={selected===id} onClick={()=>select(id)}>
          <span className={styles.nodeMeta}><Icon size={16} aria-hidden="true"/><small>{id==='image'||id==='video'?'Vedmax':'Gravity'}</small></span>
          <strong>{titles[id]}</strong></button>
        {(id==='raw'||id==='prepared') && <button data-port="output" className={styles.output} style={{top:`calc(50% + ${promptOffset(id)}px)`}}
          onPointerDown={e=>{
            if(!e.isPrimary || e.button!==0)return;
            skipClick.current=false;
            cable.current={source:id,pointer:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={e=>{
            const active=cable.current;
            if(!active || active.pointer!==e.pointerId || active.source!==id)return;
            if(!active.moved && Math.hypot(e.clientX-active.x,e.clientY-active.y)<4)return;
            active.moved=true;
            const rect=board.current!.getBoundingClientRect();
            connect(id);setTip({x:(e.clientX-rect.left)*1000/rect.width,y:(e.clientY-rect.top)*400/rect.height});
          }}
          onPointerUp={e=>{
            const active=cable.current;
            if(!active || active.pointer!==e.pointerId)return;
            if(active.moved){
              skipClick.current=true;
              const port=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-input]');
              const target=port?.dataset.input;
              if(board.current?.contains(port??null) && (target==='image'||target==='video'))wire(target,id);
              else connect(null);
            }
            cable.current=null;setTip(null);
          }}
          onLostPointerCapture={()=>{if(cable.current){cable.current=null;connect(null);setTip(null);}}} aria-label={titles[id]+'输出端口'} aria-pressed={source===id} onClick={()=>{if(skipClick.current){skipClick.current=false;return;}connect(source===id?null:id);}}/>}
        {(id==='image'||id==='video') && <button data-port="input" data-input={id} className={styles.input} aria-label={titles[id]+'输入端口'} onClick={()=>{if(source)wire(id,source);else select(id);}}/>}
      </div>;})}
    </div></div>
    <p className={styles.hint}>{source?'已选「'+titles[source]+'」输出，点击生成节点左侧端口连接。':'拖动节点调整布局；拖动或依次点击蓝色端口连接提示词。'}</p>
    <section ref={inspector} tabIndex={-1} aria-label="节点设置" className={styles.inspector}><h3><Settings2 size={19}/>{titles[selected]}</h3>
      {selected!=='raw' && <PipelinePanel stage={selected} graph={draft} update={pipeline=>setDraft({...draft,pipeline})}/>}
      {selected==='raw' && <p>输入由用户确认的提示词、模型和参考素材。参考素材直接传给生成节点。</p>}
      {selected==='prepared' && <p>{(['image','video'] as const).filter(k=>draft[k].input==='prepared').map(k=>titles[k]).join('、') || '暂无分支'}使用组装结果。</p>}
      {selected==='prepared' && <label>提示词处理<select value={draft.whitespace} onChange={e=>setDraft({...draft,whitespace:e.target.value as Workflow['whitespace']})}><option value="keep">保留原文</option><option value="trim">清除首尾空白</option></select></label>}
      {isBranch && <><label>提示词输入<select value={draft[selected].input} onChange={e=>wire(selected,e.target.value as Input)}><option value="raw">创作输入 · 原文</option><option value="prepared">提示词组装 · 处理结果</option></select></label>
        <label>默认画面比例<select value={draft[selected].ratio} onChange={e=>setDraft({...draft,[selected]:{...draft[selected],ratio:e.target.value}})}>{ratios.map(r=><option key={r} value={r}>{r} · {r==='1:1'?'正方形':r==='16:9'?'横屏':'竖屏'}</option>)}</select></label>
        {selected==='video' && <label><input type="checkbox" checked={draft.audio} onChange={e=>setDraft({...draft,audio:e.target.checked})}/> 默认生成音频</label>}
        <GenerationRules kind={selected} graph={draft} update={rules=>setDraft({...draft,[selected]:{...draft[selected],rules}})}/></>}
      <NodePreview stage={selected} graph={draft}/>
    </section>
  </fieldset></>;
}
