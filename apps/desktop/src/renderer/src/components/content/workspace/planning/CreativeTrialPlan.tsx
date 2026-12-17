import { useState } from 'react';
import type { CreativeGuidance, CreativeKind } from '@gravity/core';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
const trials=[{label:'一次真实过程',goal:'观察记录方式是否容易理解，以及自己是否愿意持续制作。'}, {label:'一个具体问题',goal:'观察读者是否理解方法、提出追问；用真实依据回答。'}, {label:'一次前后变化',goal:'观察对比是否说明了变化；不把一次结果推广为普遍效果。'}];
export default function CreativeTrialPlan({guidance,kind,topic,disabled,onAdded}:{guidance:CreativeGuidance;kind:CreativeKind;topic:string;disabled:boolean;onAdded:()=>void}){
 const [trial,setTrial]=useState(0),[title,setTitle]=useState(''),[date,setDate]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 return <details><summary>安排少量试做内容</summary><p>围绕“{topic}”试几种表达。一次添加一条，先确认有真实经历或素材，再安排日期。</p><fieldset className="creative-guidance" disabled={disabled||busy}>
 <label>这条想验证什么？<select value={trial} onChange={e=>setTrial(Number(e.target.value))}>{trials.map((t,i)=><option value={i} key={t.label}>{t.label}</option>)}</select></label><p>{trials[trial].goal}</p>
 <label>具体要讲哪件事？<Textarea value={title} maxLength={200} onChange={e=>setTitle(e.target.value)} placeholder="用自己的真实情况填写，示意方向不会自动变成你的经历。"/></label>
 <label>计划日期<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
 <Button disabled={disabled||busy||!title.trim()||!date} onClick={()=>{setBusy(true);setMessage('');void window.gravity.plan.addTask({date,channel:guidance.platform,format:kind==='video'?'video_script':'note',topic:title.trim(),angle:trials[trial].label,goal:trials[trial].goal}).then(()=>{setMessage('已加入内容计划。打开新任务后，可沿用账号背景并确认本次目标。');setTitle('');onAdded();}).catch(e=>setMessage(String(e.message??e))).finally(()=>setBusy(false));}}>加入内容计划</Button><p role="status">{message}</p></fieldset></details>;
}
