import { useEffect, useRef, useState } from 'react';
import type { CreativeGuidance } from '@gravity/core';
import AccountTaskForm from '@/components/workbench/AccountTaskForm';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
export default function CreativeReflection({saved,disabled,onSave,taskId,topic,guidance,onCreated}:{saved?:string;disabled:boolean;onSave:(note:string)=>Promise<void>;taskId?:string;topic?:string;guidance?:CreativeGuidance;onCreated?:(id:string,platform:CreativeGuidance['platform'])=>void}){
 const [note,setNote]=useState(saved??''),[error,setError]=useState(''),[done,setDone]=useState(false);
 const [profile,setProfile]=useState<{id:string}|null>(null),[busy,setBusy]=useState(false),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 async function next(){setBusy(true);setError('');try{const state=await window.gravity.workbench.state() as {profile?:{id:string}};if(alive.current){if(!state.profile)throw Error('请先选择工作空间');setProfile(state.profile);}}catch(e){if(alive.current)setError(e instanceof Error?e.message:String(e));}finally{if(alive.current)setBusy(false);}}
 return <details><summary>起号复盘 · 下一条只改一个地方</summary><p>发布后记录观察，也可以先记录制作负担。没有数据就写“暂无”；播放量高低本身不能证明原因。</p><label>反馈、制作感受与下一次试验<Textarea value={note} maxLength={2000} onChange={e=>{setNote(e.target.value);setDone(false);}} placeholder="数据来自哪里、统计到哪天？评论提到什么？这条花了多久、愿意继续吗？下一条保留什么、只改变什么？"/></label><p>这是你填写的观察，不是平台核验结果。后续方案会参考它，不会自动改变已确认的账号方向。</p>{error&&<p role="alert">{error}</p>}{done&&<p role="status">复盘已保存</p>}<Button disabled={disabled||busy||!note.trim()} onClick={()=>void onSave(note).then(()=>setDone(true)).catch(e=>setError(String(e.message??e)))}>保存复盘</Button>{taskId&&guidance&&<Button variant="outline" disabled={disabled||busy} onClick={()=>void next()}>用这次观察安排下一条</Button>}{profile&&taskId&&guidance&&<AccountTaskForm key={taskId} profileId={profile.id} sourceTaskId={taskId} sourceTopic={topic} guidance={guidance} observation={note} disabled={disabled} onCancel={()=>setProfile(null)} onCreated={(result,platform)=>{if(alive.current){setProfile(null);onCreated?.(result.taskId,platform);}}}/>}</details>;
}
