import {useEffect,useState} from 'react';
import type {CanvasDetail,PlanTask} from '@gravity/core';
import {latestTaskCanvas,taskBrief,taskCanvasDefaults} from '@/lib/taskCanvas';
import WebsiteReference from '../WebsiteReference';
import {Button} from '@/components/ui/button';

export default function TaskProduction({task,body,open,disabled}:{task:PlanTask;body?:string;open:()=>void;disabled:boolean}){
 const [canvas,set]=useState<CanvasDetail|null>(null),[busy,work]=useState(true),[error,say]=useState(''),[reference,select]=useState('');
 const [confirm,ask]=useState(false);
 const api=window.gravity.canvas;
 const defaults=taskCanvasDefaults(task);
 useEffect(()=>{
   let live=true,timer:ReturnType<typeof setTimeout>;
   async function refresh(){
     try{
       const list=await api.list({taskId:task.id});
       const item=latestTaskCanvas(list,task.id,task.profileId||list[0]?.profileId);
       const c=item?await api.get(item.id):null;
       if(live){set(c);if(c?.runState?.status==='running')timer=setTimeout(refresh,1800)}
     }catch(e){if(live)say(String(e))}finally{if(live)work(false)}
   }
   void refresh();
   return ()=>{live=false;clearTimeout(timer)}
 },[task.id,task.profileId,canvas?.runState?.status]);
 async function run(){
   work(true);say('');ask(false);
   try{
     if(!canvas){
       const res=await api.dispatchAndRun({brief:taskBrief(task,body),...defaults,style:"写实电影感",taskId:task.id,autoRun:false,reuseTask:true,websiteImageId:reference});
       set(res.canvas)
     }else{
       if(canvas.runState?.status==='running')await api.stopRun(canvas.id);
       else await api.runAll(canvas.id,{forceRerun:false});
       set(await api.get(canvas.id))
     }
   }catch(e){say(String(e))}finally{work(false)}
 }
 const r=canvas?.runState;
 const refs=canvas?.nodes?.filter(n=>n.data.websiteReference&&canvas.edges.some(e=>e.source===n.id)).map(n=>n.data.snapshot?.name)??[];
 const running=r?.status==='running';
 return <section className="rounded-xl border p-4 space-y-3 text-sm">
 <strong>{canvas?.name||('任务画布 · '+(defaults.mode==='video'?'视频分镜':'图文套图'))}</strong>
 <p>{canvas?(r?.label||'草稿已就绪'):(defaults.aspectRatio+' · '+defaults.shotCount+(defaults.mode==='video'?' 镜':' 张')+' · 按任务和已保存文案编排。建草稿可能调用文字模型，不生成图片或视频。')}</p>
 {!!r?.totalCount&&<p>已完成 {r.completedCount} / {r.totalCount}　失败 {r.failedCount}</p>}
 {refs.length>0&&<p>官网参考图 · {refs.join('、')}。在画布中可查看或断开连线，已有成片保持不变。</p>}
 {!canvas&&<WebsiteReference value={reference} onChange={select}/>}
 {error&&<p role="alert">{error}</p>}
 {confirm&&<p>将执行未完成的节点，可能产生模型费用。引用的素材会发送至生成服务。完成后请进入画布检查并送审。</p>}
 <div className="flex flex-wrap gap-2">
 {(r?.status!=='completed'||!!r.failedCount)&&<Button disabled={busy||disabled} onClick={()=>canvas&&!running&&!confirm?ask(true):void run()}>{busy?'处理中…':!canvas?'建立画布草稿':running?'停止执行':confirm?'确认执行':r?.failedCount?'重试未完成节点':'开始制作'}</Button>}
 {confirm&&<Button variant="outline" onClick={()=>ask(false)}>取消</Button>}
 <Button variant="outline" disabled={busy||disabled} onClick={open}>{canvas?'进入画布查看与送审':'去画布调整方案'}</Button>
 </div></section>
}