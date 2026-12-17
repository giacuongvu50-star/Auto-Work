import type { LLMProvider, ProductionBrief } from '@gravity/core';
import { editorialBrief } from '@gravity/core';
import craft from './storyCraft.json';

export function storyMethod(brief:ProductionBrief,concept=''){
  const subject=[brief.intent,brief.directing?.synopsis,concept].join('\n');
  const relevant=Object.entries(craft).filter(([genre])=>
    genre==='人物'||genre==='动作'||(genre==='幽默'?/幽默|喜剧|搞笑/.test(subject):subject.includes(genre)));
  return [
    '根据给定故事选择适用的写法。家庭生活以熟悉的小动作和关系变化推进；喜剧让误解引出可见后果。题材资料是可选手法，用户设定优先。单条短片以这次行动的结果收束；只有明确的连续剧才组织大纲、人物、分集目录，再写本次指定的集。禁止把示例中的人物、固定集数、卡黑或反转移入无关任务。',
    ...relevant.map(([name,method])=>name+'写法\n'+method),
  ].join('\n');
}

export function screenplayConstraints(brief:ProductionBrief){
  return [
    '按自然速度为本片时长安排必要行动。用户指定最后一个动作时，到该动作清楚可见即结束。每个关键节拍交代行动起因、对象和可见结果。换位、换手或交接会改变观众理解时才写明经过。给对方接收信息和观众看清结果留出时间。',
    brief.duration<=30?'单场短片用紧凑的表演稿写作，先在脑中按真实秒数演一遍。每个节拍只写一两句，一次交接仅写一次。无关的进出、开关门、整理物件和收尾反应会占用时间，直接删去。':'',
    brief.audio==='silent'?'全片静音。仅用可见动作建立因果，不安排环境声、音效、对白、旁白或音乐，不写音效标签。':'',
  ].filter(Boolean).join(' ');
}

export const screenplayRevisionPrefix='针对本版剧本修改：';

interface Edit {before:string;after:string}
export function applyScreenplayEdits(draft:string,edits:Edit[],brief:ProductionBrief){
  if(!Array.isArray(edits)||edits.length>24)throw Error('剧本修订格式有误');
  const ranges=edits.map(edit=>{
    if(!edit||typeof edit.before!=='string'||!edit.before.trim()||typeof edit.after!=='string')throw Error('剧本修订缺少原文');
    const start=draft.indexOf(edit.before);
    if(start<0||draft.indexOf(edit.before,start+1)>=0)throw Error('剧本修订位置不唯一');
    return {start,end:start+edit.before.length,text:edit.after};
  }).sort((a,b)=>b.start-a.start);
  let result=draft,limit=draft.length;
  for(const r of ranges){
    if(r.end>limit)throw Error('剧本修订范围重叠');
    result=result.slice(0,r.start)+r.text+result.slice(r.end);
    limit=r.start;
  }
  if(!result.trim()||result.length>5600||brief.confirmedSpeech.some(line=>!result.includes(line.text)))
    throw Error('修订后的剧本不完整或遗漏已确认台词');
  if(brief.audio==='silent' && /【(?:音效|环境声|配乐|旁白|对白)】[ \t]*(?!无|静音)[^\s]/u.test(result))
    throw Error('静音剧本含有声音安排');
  return result;
}

export async function editScreenplay(provider:LLMProvider,brief:ProductionBrief,draft:string,source:string,instruction:string,signal?:AbortSignal,lockedOpening?:string){
  let feedback='';
  for(let attempt=0;attempt<2;attempt++){
    const response=await provider.complete({tier:'pro',temperature:0,maxTokens:5000,reasoningEffort:'off',signal,messages:[
      {role:'system',content:'你是剧本编辑。只输出 JSON {"edits":[{"before":"唯一匹配的连续原文","after":"替换文字"}]}。审稿检查原始要求、人物所知、行动起因与后果、说话对象、对白和操作用时、开头与结尾回扣。逐镜拍法由后续分镜决定。局部修稿只改用户指定处和必要的因果衔接，保留所有其他原文、已确认台词、道具和时段。全稿审查时逐字找出用户指定结尾以后的新增动作，以一个删除补丁删去。按各节拍实际可用时长和人物站位演一遍，拥挤时前移必要准备、调整相邻节拍用时或删去重复动作。保留指定情节、结尾和已锁定的时段。局部修订时只执行本次意见。'+screenplayConstraints(brief)},
      {role:'user',content:JSON.stringify({brief:editorialBrief(brief),source,draft,instruction,feedback,...(lockedOpening?{lockedOpening,rule:'开场逐字保留，修订从其后开始。'}:{})})},
    ]});
    try{
      if(response.finishReason==='length')throw Error('剧本审稿未完整返回');
      const changes=JSON.parse(response.content.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi,''));
      const next=applyScreenplayEdits(draft,changes.edits,brief);
      if(instruction.startsWith(screenplayRevisionPrefix)&&next===draft)throw Error('局部修改未落实到原文');
      if(lockedOpening&&!next.startsWith(lockedOpening))throw Error('修订改变了已选开场');
      return next;
    }catch(error){
      if(attempt===1)throw error;
      feedback=error instanceof Error?error.message:'请用准确的原文位置重试';
    }
  }
  throw Error('剧本修订未完成');
}
