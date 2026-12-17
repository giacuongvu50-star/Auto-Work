import { useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { GUIDE_STAGES, guideHelp, type GuideAction, type PlanTask, type WorkbenchGuide as Guide } from '@gravity/core';
import './workbench-guide.css';
export default function WorkbenchGuide({embedded=false,guide,error,loading,busy,showQuestion=true,compact=false,tasks,onRetry,onAction,onSelectTask}:{embedded?:boolean;guide:Guide|null;error:string;loading:boolean;busy:boolean;showQuestion?:boolean;compact?:boolean;tasks:PlanTask[];onRetry:()=>void;onAction:(action:GuideAction)=>Promise<void>;onSelectTask:(id:string)=>void}){
 const [pending,setPending]=useState(false),[actionError,setActionError]=useState('');
 async function run(action:GuideAction){if(pending||busy||loading)return;setPending(true);setActionError('');try{await onAction(action);}catch(e){setActionError(e instanceof Error?e.message:'操作未完成，请重试');}finally{setPending(false);}}
 if(error)return <section className="workbench-guide" aria-label="下一步引导"><p role="alert">暂时无法确定下一步：{error}</p><button type="button" onClick={onRetry} disabled={loading}>重新读取进度</button></section>;
 if(!guide)return <section className="workbench-guide" aria-label="下一步引导"><p role="status">正在查看你已经完成的步骤…</p></section>;
 if(embedded&&guide.actions.every(action=>action.kind==='navigate')&&!guide.accountTask)return null;
 const help=guideHelp(guide);
 // docs/50 §3.1：任一时刻只有一个主行动；确认方向在核对弹层里完成，不再并列成主按钮。
 const primaryActions=guide.actions.slice(0,1);
 const otherActions=guide.actions.filter(action=>!primaryActions.includes(action));
 const index=GUIDE_STAGES.findIndex(s=>s.id===guide.stage);
 return <section className={`workbench-guide${embedded?" workbench-guide-embedded":""}${compact?" workbench-guide-compact":""}`} aria-label="下一步引导" aria-busy={loading||pending}>
  {!embedded&&<><div className="workbench-guide-top"><span>当前步骤 · {GUIDE_STAGES[index]?.label}</span><details><summary>查看完整流程<ChevronDown size={14} aria-hidden="true"/></summary><ol>{GUIDE_STAGES.map(step=><li key={step.id} aria-current={step.id===guide.stage?'step':undefined}>{step.label}</li>)}</ol></details></div>
  <h2>{guide.title}</h2>{showQuestion&&!compact&&<p className="workbench-guide-why">{guide.why}</p>}
  {guide.topic&&<p className="workbench-guide-topic">当前作品：{guide.topic}</p>}</>}
  {showQuestion?<><p className="workbench-guide-question">{guide.question}</p>{!compact&&<p className="workbench-guide-how">{guide.how}</p>}</>:!compact&&<details className="workbench-guide-help"><summary>查看这一步的说明</summary><p className="workbench-guide-why">{guide.why}</p><p className="workbench-guide-how">{guide.how}</p></details>}
  {compact?<details className="workbench-guide-expanded"><summary>查看说明与示例<ChevronDown size={14} aria-hidden="true"/></summary><div><p className="workbench-guide-why">{guide.why}</p><p className="workbench-guide-how">{guide.how}</p><div className="workbench-guide-support">{help.example&&<p>{help.example}</p>}{help.checks&&<ul>{help.checks.map(check=><li key={check}>{check}</li>)}</ul>}{help.suggestion&&<button type="button" disabled={busy||pending||loading} onClick={()=>void run({kind:'chat',label:'请给我一个建议',message:help.suggestion!})}>我不确定，请给我建议</button>}</div><p className="workbench-guide-outcome">完成这一步后：{help.outcome}</p></div></details>:<>{<details className="workbench-guide-support"><summary>{help.example?'不知道怎么回答？看个例子':'这一步需要核对什么？'}</summary>{help.example&&<p>{help.example}</p>}{help.checks&&<ul>{help.checks.map(check=><li key={check}>{check}</li>)}</ul>}{help.suggestion&&<button type="button" disabled={busy||pending||loading} onClick={()=>void run({kind:'chat',label:'请给我一个建议',message:help.suggestion!})}>我不确定，请给我建议</button>}</details>}</>}

  <div className="workbench-guide-actions">{primaryActions.map((action,index)=><button key={action.label} type="button" data-primary={index===0} disabled={busy||pending||loading} onClick={()=>void run(action)}>{pending?'正在处理…':action.label}<ArrowRight size={15} aria-hidden="true"/></button>)}
  {otherActions.length>0&&<details className="workbench-guide-alternatives"><summary>其他操作</summary><div>{otherActions.map(action=><button key={action.label} type="button" disabled={busy||pending||loading} onClick={()=>void run(action)}>{action.label}</button>)}</div></details>}</div>
  {!compact&&<p className="workbench-guide-outcome">完成这一步后：{help.outcome}</p>}
  {guide.accountTask&&<div className="account-task-context"><strong>本次投入：{guide.accountTask.minutes} 分钟 · {guide.topic}</strong><p>{guide.accountTask.reason}</p><p>需要的材料：{guide.accountTask.resources}</p>{guide.accountTask.observation&&<p>上一条的用户观察（未核验）：{guide.accountTask.observation}</p>}</div>}
  {actionError&&<p role="alert">{actionError}</p>}
  {tasks.filter(t=>t.status!=='skipped').length>1&&<label className="workbench-guide-task-picker">换一篇继续<select value={guide.taskId??''} disabled={busy||pending||loading} onChange={e=>onSelectTask(e.target.value)}><option value="">按当前进度推荐</option>{tasks.filter(t=>t.status!=='skipped').map(t=><option key={t.id} value={t.id}>{t.date} · {t.topic}</option>)}</select></label>}
 </section>;
}
