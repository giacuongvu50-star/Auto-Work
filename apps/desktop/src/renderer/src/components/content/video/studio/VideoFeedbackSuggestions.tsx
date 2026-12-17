import { Clapperboard, Focus, Hand, Move, Target, Camera, Eye, UserRound, ScanLine } from 'lucide-react';
import type { CreativeGuidance, PlanTask } from '@gravity/core';
import type { GuidedVideoPlan } from '../../../../../../main/media/video/guidedVideo';
import { Button } from '@/components/ui/button';

/** Small, contextual edits; selecting one only edits the feedback draft. */
export default function VideoFeedbackSuggestions({ task, guidance, plan, shotIndex, value, disabled, onChange }: {
  task:PlanTask; guidance?:CreativeGuidance; plan:GuidedVideoPlan; shotIndex:number;
  value:string; disabled:boolean; onChange:(value:string)=>void;
}) {
  const shot=plan.outline.shots[shotIndex];
  if(!shot)return null;
  const scope=`第 ${shotIndex+1} 个镜头「${shot.title}」：`;
  const taskOption=guidance?.purpose==='product'
    ? {label:'突出产品重点',text:`围绕「${task.topic}」，更清楚地呈现${guidance.product?.sellingPoint || '已确认的产品重点'}，减少无关画面。`}
    : guidance?.direction==='teach'
      ? {label:'步骤更清楚',text:`围绕「${task.topic}」，按实际操作顺序讲清关键步骤，减少无关画面。`}
      : guidance?.direction==='story'
        ? {label:'转折更清楚',text:`围绕「${task.topic}」，让已有故事的前后变化更清楚，保留原有情节。`}
        : guidance?.direction==='record'||/日常|生活|下班|通勤|独居|vlog/i.test(task.topic)
          ? {label:'更像日常记录',text:`围绕「${task.topic}」，减少刻意摆拍，让画面和动作更自然。`}
          : {label:'紧扣任务主题',text:`让画面更直接地表达「${task.topic}」，减少与主题无关的场景。`};
  const staticCamera=/固定|静止|不移动/.test(plan.outline.match?.camera ?? '');
  const personal=guidance?.purpose==='account'||shot.camera==='selfie'||shot.camera==='pov';
  const cameraChoices=shot.camera==='selfie'
    ? [{label:'像我自己拿手机拍',text:scope+'要像我自己拿手机拍自己，不要像别人站在旁边拍我。',Icon:Camera}]
    : shot.camera==='pov'
      ? [{label:'像我眼睛看到的',text:scope+'让观众看到我眼前的画面，不要从外面拍我的背影或全身。',Icon:Eye}]
      : personal ? [{label:'改成自己拿手机拍',text:scope+'改成我自己拿手机拍自己。',Icon:Camera},{label:'改成我眼睛看到的',text:scope+'改成我眼前看到的画面。',Icon:Eye}] : [];
  const choices=[
    ...cameraChoices,
    ...(personal?[{label:'不要露脸',text:scope+'不要拍到我的脸，动作也要在看得见的范围里。',Icon:UserRound}]:[]),
    {label:staticCamera?'构图更简洁':'镜头慢一点',text:scope+(staticCamera?'保持固定机位，减少背景干扰，让主体更清楚。':'放慢镜头移动速度，保留原来的移动方向和主体动作。'),Icon:staticCamera?Focus:Move},
    {label:'动作简单些',text:scope+'只保留一个清楚的主要动作，其他设定不变。',Icon:Hand},
    {label:'更接近参考',text:scope+'让光线、颜色和构图更接近已选参考，保留本任务的主体与内容。',Icon:Clapperboard},
    {label:'帮我检查不合理的地方',text:scope+'看看画面和动作有没有矛盾，帮我改顺，保留原来的想法。',Icon:ScanLine},
    ...(!personal?[{...taskOption,Icon:Target}]:[]),
  ];
  const lines=value.split('\n');
  return <div className="guided-video-feedback-options" role="group" aria-label="常见修改方向">
    {choices.map(({label,text,Icon})=>{
      const selected=lines.includes(text);
      const next=selected?lines.filter(line=>line!==text).join('\n'):(value?value+'\n'+text:text);
      return <Button key={label} type="button" variant="outline" size="sm" aria-pressed={selected} disabled={disabled||!selected&&next.length>2000} onClick={()=>onChange(next)}><Icon size={16} aria-hidden="true"/>{label}</Button>;
    })}
  </div>;
}
