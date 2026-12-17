import {selectProductionConcept,reviewPromotionDraft} from './productionConcept';
import type { ShotDesign } from '../production/direction/production-directing';
import type {LLMProvider} from '../providers/types';
import {parseProductionDirecting,type ProductionDirecting} from '../production/direction/production-directing';
export const PRODUCTION_DIRECTING_RULES=`brief.directing是用户保存的人物与剧本。遵守固定项，变化只限flexible；人物声音仅是表达参考，不授权克隆或新增台词。original允许符合用户要求的虚构情节；factual与reference不能编造真实经历、身份、效果或参考观察。梗概、场景、人物关系与情绪通过可见行动表现。directing.shots非空时是已编辑锁定的镜头表：逐镜逐字段保留id/sceneId（若有）/start/end/purpose/camera/endCamera/framing/movement/initialState/action/endState/transition/sound；只补充referenceIds/referenceWindow、render、actionCheck及验收项，不重排故事。新的剧本要求与锁定镜头冲突时明确指出需要用户修改的镜头，不擅自删除或改写。参考图片是否真正提交由调用方决定，不能把文件编号当成观察证据。`;
export async function draftProductionDirecting(provider:LLMProvider,intent:string,current:ProductionDirecting,signal?:AbortSignal):Promise<ProductionDirecting>{
 if(typeof intent!=='string'||!intent.trim()||intent.length>12000)throw Error('请填写12000字以内的想法');
 const plan=parseProductionDirecting(current);
 let selected=plan.mode==='original'&&!plan.synopsis.trim()&&!plan.shots.length&&!plan.scenes.length
   ?await selectProductionConcept(provider,{intent,plan},signal):undefined;
 const write=async()=>{
  const response=await provider.complete({tier:'pro',reasoningEffort:'off',temperature:0.2,maxTokens:6500,signal,messages:[{role:'system',content:PRODUCTION_DIRECTING_RULES+`按 selected.concept 的开场、功能改变行动、后段揭示顺序排场，前场不提前说明后场答案。沿用 selected.concept 中已选情节，未提供时依用户原案。整理为可编辑的剧本草稿，不调用图片或视频生成。保留被分镜引用的场景及其id，保留已有角色id和用户设定，不新增referenceAssetId；没有参考时不声称看过画面。original可提出虚构人物与情节；factual/reference只整理用户资料，未知写待确认。给出梗概与最多12个场景，场景包括地点/时段/光线、主要布局与关键道具位置。场景行动写谁对谁说、外在反应和行动结果，换场或跨天给观众可辨的线索。角色最多6个，区分外观、服装、声音表达、关系、固定项与允许变化。仅返回JSON：{"mode":"original|factual|reference","synopsis":"梗概","characters":[{"id":"c1","name":"人物名","appearance":"外观","wardrobe":"服装","voice":"声音表达","relationship":"关系与性格","fixed":"固定项","flexible":"允许变化"}],"scenes":[{"id":"scene1","setting":"场景固定布局、时段与光线","props":"有关键道具时写外观、摆位及用户指定或参考来源","action":"行动","emotion":"情绪推进"}],"shots":[]}。shots由程序保留，不能改动已有分镜；不要输出分析过程。`},{role:'user',content:JSON.stringify({intent,plan,selected})}]});
  if(response.finishReason==='length')throw Error('剧本草稿未完整返回，原稿已保留');
  const raw=JSON.parse(response.content.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
  const next=parseProductionDirecting({...raw,mode:plan.mode,shots:plan.shots});
  next.characters=next.characters.map(c=>{const old=plan.characters.find(x=>x.id===c.id);return {...c,...(old?.referenceAssetId?{referenceAssetId:old.referenceAssetId}:{referenceAssetId:undefined})};});
  if(plan.characters.some(c=>!next.characters.some(n=>n.id===c.id)))throw Error('剧本草稿遗漏已有角色，原稿已保留');
  return next;
 };
 let draft=await write();
 if(selected?.reason){
   const {issue}=await reviewPromotionDraft(provider,{intent,plan,selectedConcept:selected.concept,screenplay:draft.scenes.map(s=>s.action).join('\n')||draft.synopsis},signal);
   if(issue){
     selected=await selectProductionConcept(provider,{intent,plan,previousConcept:selected.concept},signal,issue);
     draft=await write();
     const {issue:remaining}=await reviewPromotionDraft(provider,{intent,plan,selectedConcept:selected.concept,screenplay:draft.scenes.map(s=>s.action).join('\n')||draft.synopsis},signal);
     if(remaining)throw Error('宣传剧本未通过选稿复核：'+remaining);
   }
 }
 return draft;
}

export function directingFramePrompt(plan:ProductionDirecting,shot:ShotDesign):string {return ['视频分镜关键帧，呈现这一镜的起始构图；不画分镜表、文字、字幕或水印。',...plan.scenes.filter(scene=>scene.id===shot.sceneId).map(scene=>'本场空间与光线：'+scene.setting+(scene.props?'。道具设定：'+scene.props:'')),...plan.characters.map(c=>`人物${c.name}：${c.appearance}；服装${c.wardrobe}；保持${c.fixed}；允许变化${c.flexible}`),`景别与构图：${shot.framing}；开始状态：${shot.initialState}；动作意图：${shot.action}。动作意图仅供理解。严格画动作发生前的手势、道具位置和屏幕状态，人物尚未拿起的道具留在原处。画面只呈现一个时刻，不把起止状态画成多格。`].join('\n');}
