import {applyVideoWatermarkRule} from '../../prompts/videoVisualRules';
import type {ProductionBrief,ProductionScript} from './production-video';
import {mouthOutsideFrame} from '../direction/video-script-safety';

export const VIDEO_PROMPT_VERSION='video-direction-1' as const;
export interface ShotRenderPrompt {
  version:typeof VIDEO_PROMPT_VERSION;
  modelId:'MiniMax-H3'|'MiniMax-H3-Lite'|'wan3.0-video';
  visual:string;
  speechLanguage?:string;
  offscreenSpeakers?:string[];
  ambience:string;
  music:string;
  constraints:string[];
}
export type VideoReferenceBinding={type:'image'|'video';index:number;purpose:'source'|'art-direction'|'identity'|'previous-end'|'action-match'|'next-start'};
export function parseShotRenderPrompt(value:unknown,modelId:ProductionBrief['modelId']):ShotRenderPrompt {
  const v=value as ShotRenderPrompt;
  if(!v||v.version!==VIDEO_PROMPT_VERSION||v.modelId!==(modelId??'MiniMax-H3-Lite'))throw Error('镜头提示词版本或目标模型不一致');
  for(const key of ['visual','ambience','music'] as const){
    if(typeof v[key]!=='string'||v[key].length>(key==='visual'?4200:800)||key==='visual'&&!v[key].trim())throw Error('镜头模型提示词缺失或过长');
  }
  if(!Array.isArray(v.constraints)||v.constraints.length>12||v.constraints.some(s=>typeof s!=='string'||!s.trim()||s.length>400))throw Error('镜头约束格式无效');
  if(v.speechLanguage!==undefined&&(typeof v.speechLanguage!=='string'||v.speechLanguage.length>60||/[<>\[\]\n]/.test(v.speechLanguage)))throw Error('台词语言标记无效');
  if(v.offscreenSpeakers!==undefined&&(!Array.isArray(v.offscreenSpeakers)||v.offscreenSpeakers.length>12||
    v.offscreenSpeakers.some(s=>typeof s!=='string'||!s.trim()||s.length>60)))throw Error('画外说话人无效');
  // Labels are assigned only after actual media inputs are known.
  if(/<(?:Picture|Video|Audio|Subject)\s+\d+>|(?:图|图片|视频|音频)\s*\d+/.test([v.visual,v.ambience,v.music,...v.constraints].join('\n')))throw Error('素材编号由实际输入绑定，模型描述不能自行生成编号');
  return {version:VIDEO_PROMPT_VERSION,modelId:v.modelId,...(v.offscreenSpeakers?.length?{offscreenSpeakers:[...new Set(v.offscreenSpeakers.map(s=>s.trim()))]}:{}),...(v.speechLanguage?{speechLanguage:v.speechLanguage}:{}),visual:v.visual.trim(),ambience:v.ambience.trim(),music:v.music.trim(),constraints:v.constraints.map(s=>s.trim())};
}
const purposes={
 'art-direction':{en:'the opening scene art reference for the approved layout, lighting, character appearance and initial hero prop state; follow the shot for action and camera',zh:'开场美术参考；沿用已定空间布局、主光、人物外观及关键道具初始状态，动作和机位按本镜执行'},
 source:{en:'the supplied visual reference for the approved action, camera and scene; use only the selected action, without continuing into new events or copying its audio',zh:'已选片段的动作、机位与场景参考；只采用已确认动作，不续写后续事件，不复制原音轨'},
 identity:{en:'the actual approved character appearance, clothing and color reference; do not copy its pose or camera position',zh:'已确认人物外观、服装与色调参考，不复制其姿态或机位'},
 'action-match':{en:'the preceding shot at the cut; preserve the completed action and positions of people and props, using the new approved camera angle',zh:'上镜切点的人物和道具位置；承接已完成的动作，采用本镜已定的新机位'},
 'previous-end':{en:'the actual previous shot ending; continue from these visible subject, hand and object positions, following the approved motion direction',zh:'前一镜实际结束状态；从这些人物、手与道具位置继续，遵循本镜动作方向'},
 'next-start':{en:'the retained next shot opening; end this shot in a compatible visible state',zh:'后续保留镜头的开始状态；本镜结束须与其可见状态衔接'},
};
export function referenceBindingText(model:string,ref:VideoReferenceBinding):string {
  if(!Number.isInteger(ref.index)||ref.index<1||!purposes[ref.purpose])throw Error('参考绑定无效');
  return model==='wan3.0-video'?`${ref.type==='image'?'图':'视频'}${ref.index}：${purposes[ref.purpose].zh}。`:`<${ref.type==='image'?'Picture':'Video'} ${ref.index}> is ${purposes[ref.purpose].en}.`;
}
/** Serialize already-reviewed model wording. This never invents or translates creative facts. */
export function renderAdaptedShot(brief:ProductionBrief,script:ProductionScript,index:number,refs:VideoReferenceBinding[]=[]):string {
  const shot=script.shots[index];if(!shot?.render)throw Error('镜头缺少模型适配提示词，请重新整理方案');
  const render=parseShotRenderPrompt(shot.render,brief.modelId),speeches=brief.confirmedSpeech.filter(s=>s.shot===index);
  if(render.modelId!=='wan3.0-video'&&speeches.length&&!render.speechLanguage)throw Error('H3 台词缺少原文语言标记，请重新整理');
  const hidden=mouthOutsideFrame([script.continuity,shot.framing,shot.initialState,shot.action,shot.endState].join('；'));
  const bindings=refs.map(ref=>referenceBindingText(render.modelId,ref));
  const forbidden=shot.actionCheck?.forbidden??[];
  const constraints=render.constraints.filter(c=>!forbidden.includes(c));
  const cue=shot.actionCheck?.cue;
  const scene=brief.directing?.scenes.find(item=>item.id===shot.sceneId);
  const setting=[scene?.setting,scene?.props].filter(Boolean).join('；');
  const sceneText=setting?[render.modelId==='wan3.0-video'?'本场已定环境：'+setting:'Approved setting for this shot: '+setting]:[];
  if(index>0 && shot.transition.matchAction){
    sceneText.push(render.modelId==='wan3.0-video'
      ? '切入本镜时的已定状态：'+shot.initialState
      : 'Approved state at the cut (use the framing of this shot): '+shot.initialState);
  }
  const card=shot.screenCard;
  if(card){
    const at=card.start-shot.start,until=card.end-shot.start;
    sceneText.push(render.modelId==='wan3.0-video'
      ? `本镜第${at}至${until}秒由剪辑叠入已确认的全屏文字卡。素材只保留稳定的承接画面，若有设备，操作时屏幕朝操作者、嘴部可见；不绘制或朗读文字卡。`
      : `At ${at}–${until}s of this shot, editing supplies the full-screen text card. Keep a stable clean plate. If someone operates a device, its display faces the operator without covering the mouth. Do not paint or read out the record.`);
  }
  const cueText=cue ? [`[${cue.at}s] ${cue.visible}`] : [];
  const constraintText=[...sceneText,...cueText,...constraints,...(forbidden.length?[render.modelId!=='wan3.0-video'?'Forbidden actions (never depict any of these):':'禁止事项（以下每项均不得出现）：',...forbidden.map(c=>'- '+c)]:[])].join('\n');
  let result:string;
  if(render.modelId!=='wan3.0-video') {
    const speakers=[...new Set(speeches.map(s=>s.speaker))];
    const spoken=speeches.length?speeches.map(speech=>`${speech.delivery?'Delivery direction (not spoken): '+JSON.stringify(speech.delivery)+'. ':''}${speech.speaker} (S${speakers.indexOf(speech.speaker)+1})${speech.listener?' addressing '+JSON.stringify(speech.listener):''} ${speech.kind==='voiceover'?'says in an off-screen voiceover':'says'}: <d>[${render.speechLanguage}] ${speech.text}</d>. ${speech.kind==='voiceover'?'The visible subject does not lip-sync to the voiceover.':render.offscreenSpeakers?.includes(speech.speaker)?'This speaker is outside the frame. Keep the visible listener reacting silently; do not lip-sync this line to the listener.':hidden?'The mouth stays outside the frame; do not reframe to show lip motion.':'Visible mouth motion follows the exact spoken words.'}`).join('\nThen, in this order: '):'No dialogue or voiceover; do not invent speech.';
    const visual=`[Shot 1] ${render.visual}\n${brief.audio==='silent'?'Complete silence throughout; no speech, music or sound effects.':spoken}\n${constraintText}`;
    const audio=`overall_soundscape: ${brief.audio==='silent'?'N/A':render.ambience||'No additional environmental sounds.'}\n\nnon_diegetic_music: ${brief.audio==='silent'?'N/A':render.music||'N/A'}`;
    result=bindings.length?`subject_definitions:\n${bindings.join('\n')}\n\nsummary: [reference generation] Generate only this approved continuous shot, using the reference roles defined above.\n\nretention_analysis:\n${refs.map(ref=>`<${ref.type==='image'?'Picture':'Video'} ${ref.index}>: partially_preserved - ${purposes[ref.purpose].en}.`).join('\n')}\n\ndetailed_description:\n${visual}\n\n${audio}`:`integrated_multimodal_description: ${visual}\n\n${audio}`;
  } else {
    const audio=brief.audio==='silent'?'完全静音，无对白、旁白、音乐和音效。':`环境声：${render.ambience||'不添加额外环境声'}。配乐：${render.music||'无'}。${speeches.length?speeches.map((speech,order)=>`第${order+1}句：${speech.kind==='voiceover'?'画外旁白，不要求画内人物张嘴':render.offscreenSpeakers?.includes(speech.speaker)?'画外人物对白，镜内听者只做反应，不对口型':hidden?'人物对白，嘴部保持画外':'人物对白，可见口型跟随原文'}；说话者${speech.speaker}${speech.listener?'，听者'+JSON.stringify(speech.listener):''}${speech.delivery?'，演法（不念出）：'+JSON.stringify(speech.delivery):''}，原文：${JSON.stringify(speech.text)}`).join('；依次说，不抢话：'):'无对白、无旁白，不新增台词。'}`;
    result=`【核心任务】\n生成已确认的当前镜头。${bindings.join('\n')}\n\n【情节概要】\n${render.visual}\n\n【音频风格】\n${audio}${constraintText?'\n\n【运镜与核心约束】\n'+constraintText:''}`;
  }
  result=applyVideoWatermarkRule(result,render.modelId!=='wan3.0-video');
  if(result.length>(render.modelId!=='wan3.0-video'?7000:12000))throw Error('模型适配提示词过长，请精简后再提交');
  return result;
}
