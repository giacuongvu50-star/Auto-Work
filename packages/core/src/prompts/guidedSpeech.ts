import type { LLMProvider } from '../providers/types';
import { VIDEO_STORY_GROUNDING_RULES } from './videoStoryGrounding';

export interface GuidedSpeechBrief {
  idea: string;
  tone: 'casual' | 'light' | 'plain';
  kind: 'dialogue' | 'voiceover';
}
export interface GuidedSpeechInput extends GuidedSpeechBrief { text: string }
export interface GuidedSpeechState {
  id: string;
  brief: GuidedSpeechBrief;
  options: string[];
  status: 'draft' | 'confirmed';
  text: string;
}
export function parseGuidedSpeechBrief(value: unknown): GuidedSpeechBrief {
  const v=value as GuidedSpeechBrief;
  if(!v||typeof v.idea!=='string'||!v.idea.trim()||v.idea.length>2000||!['casual','light','plain'].includes(v.tone)||!['dialogue','voiceover'].includes(v.kind))throw Error('先说说这句想表达什么，再一起拟台词');
  return {idea:v.idea.trim(),tone:v.tone,kind:v.kind};
}
export const GUIDED_SPEECH_SYSTEM = `你和用户一起完善短视频里真正说出口的话。用户已在brief.idea说明本镜想表达什么，brief.tone为casual随口聊天、light轻松、plain平实简短，kind为对白或旁白。只为当前镜头拟1至2句备选，每个备选是一种完整说法，不是连续两句；不自动写入正式脚本。
${VIDEO_STORY_GROUNDING_RULES}
brief.idea是本轮原话。以其中的意思和明确原句为准；previous是尚未确认的旧候选，不是事实来源。shot只帮助理解动作、可见内容和口头节奏；旧分镜中未经用户说明的时间与经历不能带进台词。
像一个人在当时的场景里随口说话：短句、常用词、顺口的语序，允许自然停顿。不要为了显得口语堆“哎、呀、哈哈”，不要金句、抒情升华、书面串词或替用户表演情绪。没有要求不打招呼、不喊“家人们”、不加营销口号。轻松不等于擅自加笑话，平实不等于机械播报画面。两版意思一致，仅措辞或节奏略有区别。
每版适合6秒内说完，通常8至24个汉字即可，意思已完整时不凑字数。用户明确指定原句时只返回该原句一个备选，不擅自改字；超出6秒可由用户在编辑区缩短，不截断原句。仅输出JSON：{"options":["实际说出的第一种说法","实际说出的第二种说法"]}。不要输出说话者标签、镜头提示或分析。`;
export async function draftGuidedSpeech(provider:LLMProvider,input:{brief:GuidedSpeechBrief;shot:{title:string;picture:string};analysis:unknown;taskIntentAndPreference:string;userRevisions?:string[];previous?:string[]}) {
  const brief=parseGuidedSpeechBrief(input.brief);
  const result=await provider.complete({tier:'pro',reasoningEffort:'off',maxTokens:1000,signal:AbortSignal.timeout(60000),messages:[{role:'system',content:GUIDED_SPEECH_SYSTEM},{role:'user',content:JSON.stringify({...input,brief})}]});
  if(result.finishReason==='length')throw Error('台词没有完整返回，请重试；你的想法仍保留');
  const value=JSON.parse(result.content.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
  if(!Array.isArray(value.options)||value.options.length<1||value.options.length>2||value.options.some((s:unknown)=>typeof s!=='string'||!s.trim()||s.length>500))throw Error('台词没有完整返回，请重试；你的想法仍保留');
  return [...new Set<string>(value.options.map((s:string)=>s.trim()))];
}
