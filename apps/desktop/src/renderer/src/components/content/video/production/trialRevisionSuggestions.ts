import type {ProductionPreparationView,ProductionJobView} from '@gravity/core';
export interface TrialRevisionSuggestion {id:string;label:string;detail:string;source:string;revision:string}
const aspects:Record<string,string>={intent:'要求',camera:'机位',action:'动作',audio:'声音',continuity:'衔接'};
/** Use only the current artifact's evidence and the shot actually generated for the trial. */
export function trialRevisionSuggestions(preparation:ProductionPreparationView|null,job:ProductionJobView):TrialRevisionSuggestion[]{
 const shot=preparation?.script?.shots[0];
 if(!preparation||!shot||job.kind!=='trial'||job.version!==preparation.version)return [];
 const choices:TrialRevisionSuggestion[]=[];
 const report=job.review?.artifactHash===job.artifact?.sha256?job.review?.report:undefined;
 const add=(id:string,label:string,detail:string,source:string,revision:string)=>{
  if(!detail.trim()||choices.some(c=>c.revision===revision))return;
  choices.push({id:id+":"+revision,label,detail,source,revision});
 };
 for(const [index,item] of (report?.items??[]).entries()){
  if(item.shotId!==shot.id||item.verdict!=='different'||!item.repair?.trim()||(!Number.isFinite(item.time)||item.time<shot.start||item.time>shot.end))continue;
  add(`review-${index}`,`第 1 镜 · ${item.time} 秒 · ${aspects[item.aspect]??'效果'}`,item.repair,`自动核对发现：${item.evidence}`,`第1镜（${shot.start}–${shot.end}秒），针对${item.time}秒的${aspects[item.aspect]??'效果'}问题：${item.repair}`);
 }
 // These are optional ways to restore the agreed plan, not claims that the video failed.
 const brief=preparation.brief;
 const latest=brief.revisions?.at(-1);
 if(latest)add('requirement','落实最近的修改要求',latest,'来自你最近确认的修改',`请在第1镜落实最新修改：${latest}`);
 else {
  const check=preparation.script?.checks?.find(c=>c.shotIds.includes(shot.id));
  const requirement=check&&preparation.script?.requirements[check.requirement];
  if(requirement)add('requirement','落实本镜要求',requirement,'来自本镜对应的项目要求',`第1镜须落实：${requirement}。以用户最新要求为准。`);
 }
 const covered=new Set((report?.items??[]).filter(i=>i.shotId===shot.id&&i.verdict==='different'&&i.repair?.trim()).map(i=>i.aspect));
 if(!covered.has('action'))add('action','按分镜还原动作',shot.action,'来自第 1 镜已确认分镜',`第1镜动作按已确认分镜执行：${shot.initialState}；${shot.action}；结束于${shot.endState}。${shot.actionCheck?`方向：${shot.actionCheck.direction}；禁止：${shot.actionCheck.forbidden.join('、')}。`:''}`);
 if(!covered.has('camera'))add('camera','按分镜调整机位',`${shot.framing}；${shot.movement}`,'来自第 1 镜构图与相机运动',`第1镜保持已确认机位：${shot.framing}；${shot.movement}。`);
 if(!covered.has('audio')){
  const speech=brief.confirmedSpeech?.filter(s=>s.shot===0).map(s=>s.text)??[];
  const sound=brief.audio==='silent'?'不生成声音':[`环境声：${shot.sound.ambience||'无'}`,`配乐：${shot.sound.music||'无'}`,speech.length?`台词：${speech.join('；')}`:'无对白、无旁白'].join('；');
  add('audio','按方案调整声音',sound,'来自本镜声音安排与已确认台词',`第1镜声音按已确认要求执行：${sound}。`);
 }
 return choices.slice(0,7);
}
