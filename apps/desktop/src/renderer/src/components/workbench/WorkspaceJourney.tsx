import { useEffect, useState } from 'react';
import { ArrowRight, ChevronDown, Check } from 'lucide-react';
import { GUIDE_DISPLAY_STEPS, GUIDE_STAGES, guideDisplayStep, guideTask, type GuideAction, type PlanTask } from '@gravity/core';
import type { Page } from '../layout/nav-data';
import { useViewContext } from '../chat/ViewContextProvider';
import { useWorkshopMemory } from '../content/workspace/tasks/useWorkshopMemory';
import { useWorkbenchGuide } from './useWorkbenchGuide';
import './workspace-journey.css';

const steps = GUIDE_DISPLAY_STEPS;

/** 全局引导只读真实业务进度，跳转不自动生成或发布。 */
export default function WorkspaceJourney({profileId,page,tasks,taskId,providerMissing,busy,onNavigate,onContinue}:{profileId:string|null;page:Page;tasks:PlanTask[];taskId?:string;providerMissing:boolean;busy:boolean;onNavigate:(page:Page)=>void;onContinue:(action:GuideAction)=>Promise<void>}) {
 const [actionError,setActionError]=useState('');
 const [stepNote,setStepNote]=useState('');
 const [previewStep,setPreviewStep]=useState<number|null>(null);
 const [remembered,setRemembered]=useWorkshopMemory(`guide-task:${profileId??'onboarding'}`);
 const [mode]=useWorkshopMemory('mode'),[imageTask]=useWorkshopMemory('task:image'),[videoTask]=useWorkshopMemory('task:video');
 const workshopTask=page==='workshop'?(mode==='image'?imageTask:mode==='video'?videoTask:undefined):undefined;
 const {context}=useViewContext();
 const visible=context.page===page?context.selection:undefined;
 const visibleTask=visible?.kind==='task'?tasks.find(t=>t.id===visible.id)?.id:visible?.kind==='content'?tasks.find(t=>t.contentId===visible.id)?.id:undefined;
 const selected=guideTask(tasks,visibleTask||workshopTask||(['calendar','review','queue'].includes(page)?taskId:undefined)||remembered)?.id;
 useEffect(()=>{setStepNote('');setPreviewStep(null);setActionError('');},[page,selected]);
 const [variant]=useWorkshopMemory(`task-variant:${selected}`);
 const {guide,error,loading,refresh}=useWorkbenchGuide(profileId,true,selected,variant||undefined);
 useEffect(()=>{if(selected&&selected!==remembered)setRemembered(selected);},[selected,remembered,setRemembered]);
 useEffect(()=>{void refresh();},[page]);
 const progress=providerMissing?0:guide&&!error?guideDisplayStep(guide.stage):null;
 const viewing=['chat','topics','strategy','diagnosis'].includes(page)?0:page==='calendar'?1:['workshop','review'].includes(page)?2:['data','weekly','queue','accounts','autopublish'].includes(page)?3:null;
 const run=async(action:GuideAction)=>{setActionError('');setStepNote('');setPreviewStep(null);try{await onContinue(action);}catch(e){setActionError(e instanceof Error?e.message:'请先完成当前编辑');}};
 const primary=guide?.actions[0];
 const onsite=primary?.kind==='navigate'&&((primary.page===page&&(!primary.taskId||primary.taskId===(visibleTask||workshopTask||taskId||selected)))||(page==='review'&&guide?.stage==='review'));
 const continueHere=()=>{
  if(primary?.kind==='navigate'&&primary.taskStage==='media'){
   const target=Array.from(document.querySelectorAll<HTMLElement>('[data-production-task]')).find(el=>el.dataset.productionTask===selected);
   if(target){window.dispatchEvent(new CustomEvent('gravity:continue-production',{detail:{taskId:selected}}));return;}
   void run(primary);return;
  }
  setStepNote('在当前页面完成下方操作，已保存的内容会保留。');
 };
 const goStep=(index:number)=>{
  if(progress===null||index>progress){setPreviewStep(index);setStepNote(providerMissing?'先连接创作服务，再开始制作。':guide?`先完成「${guide.title}」，再进入${steps[index].label}。`:'正在读取真实进度，请稍后再试。');return;}
  if(index===progress){
   if(onsite){continueHere();return;}
   if(primary&&primary.kind!=='chat'){void run(primary);return;}
  }
  void run({kind:'navigate',page:steps[index].page,label:steps[index].label,taskId:selected,variantId:variant||undefined});
 };
 return <section className="workspace-journey" aria-label="创作流程与下一步" aria-busy={loading}>
  <nav aria-label="创作流程"><ol className="workspace-journey-rail">{steps.map((step,index)=><li key={step.page} className={index===progress?'is-current':''} data-progress={index===progress} data-complete={progress!==null&&index<progress}>
   <button className="workspace-journey-step" aria-current={index===progress?'step':undefined} aria-label={`${step.label}：${index===progress?'当前进度':progress===null?'等待进度':index<progress?'已完成，可返回':index===progress?'待继续':'查看所需步骤'}`} data-viewing={viewing===index} onClick={()=>goStep(index)}>
    <span className="workspace-journey-dot" aria-hidden="true">{progress!==null&&index<progress?<Check size={16}/>:index+1}</span>
    <span className="workspace-journey-step-copy"><strong>{step.label}{progress===index&&<span className="workspace-journey-current-label">当前进度</span>}</strong><small>{progress===index?'从这里继续':step.hint}</small></span>
   </button>
  </li>)}</ol></nav>
  <div className="workspace-journey-detail">
   {providerMissing?<><p>当前是演示模式。连接创作服务后，用自己的资料开始。</p>{page==='settings'?<p>在下面完成连接，再回到“开始”。</p>:<button className="workspace-journey-next" onClick={()=>onNavigate('settings')}>前往设置<ArrowRight size={16}/></button>}</>:
    error?<><p role="alert">暂时没能读取创作进度：{error}</p><button className="workspace-journey-next" disabled={loading} onClick={()=>void refresh()}>重新读取进度</button></>:
    !guide?<p role="status">正在查看已经完成的步骤…</p>:<>
     <div className="workspace-journey-copy"><p className="workspace-journey-progress">作品进度：{GUIDE_STAGES.find(s=>s.id===guide.stage)?.label} · <span>{guide.title}</span></p><p>{guide.topic?`当前作品：${guide.topic}`:guide.why}</p><details><summary>查看下一步说明<ChevronDown size={14}/></summary><p>{guide.how}</p><p>当前阶段：{GUIDE_STAGES.find(s=>s.id===guide.stage)?.label}</p>{!['workshop','review','calendar','queue'].includes(page)&&tasks.filter(t=>t.status!=='skipped').length>1&&<label>换一篇继续<select value={selected??''} onChange={e=>setRemembered(e.target.value)}>{tasks.filter(t=>t.status!=='skipped').map(t=><option key={t.id} value={t.id}>{t.topic}</option>)}</select></label>}</details></div>
     {primary&&(onsite&&primary.kind==='navigate'&&primary.taskStage==='media'?<button className="workspace-journey-next" disabled={busy||loading} onClick={continueHere}>{tasks.find(t=>t.id===selected)?.format==='video_script'?'继续视频制作':primary.label}<ArrowRight size={16}/></button>:onsite?<p className="workspace-journey-location">在本页继续 · {primary.label}</p>:page==='chat'&&primary.kind==='chat'?<p className="workspace-journey-location">在下方对话继续</p>:<button className="workspace-journey-next" data-secondary={false} disabled={busy||loading} onClick={()=>void run(primary)}>{primary.label}<ArrowRight size={16}/></button>)}
    </>}
  </div>
  {(stepNote||actionError)&&<div className="workspace-journey-note"><p role={actionError?'alert':'status'}>{actionError||stepNote}</p>{previewStep!==null&&<button className="workspace-journey-preview" onClick={()=>run({kind:'navigate',page:steps[previewStep].page,label:'查看已有内容',taskId:selected,variantId:variant||undefined})}>{previewStep===3?'查看已有反馈':'仍然查看此页面'}<ArrowRight size={14}/></button>}</div>}
 </section>;
}
