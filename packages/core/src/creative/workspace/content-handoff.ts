import type { Channel, ContentFormat } from '../../types';
import { CHANNEL_LABELS, CHANNEL_SELECTABLE_FORMATS, isKnownChannel } from '../../types';

export interface ContentHandoffDraft {
 date:string; channel:Channel; format:ContentFormat; topic:string; goal:string;
 title:string; body:string; hashtags:string[]; coverIdea:string; mediaPlan:string[];
 mediaKind:'images'|'video';
}
export interface ContentHandoff { schema:'gravity.content-handoff.v1'; profileId:string; draft:ContentHandoffDraft }
export function contentHandoffMediaKind(format: ContentFormat): ContentHandoffDraft['mediaKind'] {
 return format === 'video_script' ? 'video' : 'images';
}
/** 校验错误和模型说明使用相同的合法组合，避免媒体字段绕过任务格式限制。 */
export function contentHandoffFormatOptions(channel: Channel): string {
 return CHANNEL_SELECTABLE_FORMATS[channel].map(format => `format=${format}, mediaKind=${contentHandoffMediaKind(format)}`).join('；');
}
/** 模型输出、历史消息和 IPC 入口复用同一组限制。 */
export function parseContentHandoffDraft(value:unknown):ContentHandoffDraft {
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('作品信息不完整，请重新整理');
 const v=value as Record<string,unknown>;
 const text=(key:string,max:number,optional=false)=>{
  const raw=v[key];if(optional&&raw===undefined)return '';
  if(typeof raw!=='string'||(!optional&&!raw.trim())||raw.length>max)throw new Error(`作品字段 ${key} 缺失或过长，请重新整理`);
  return raw.trim();
 };
 const date=text('date',10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)throw new Error('请明确有效的创作日期');
 if(!isKnownChannel(v.channel))throw new Error('渠道与内容形式不匹配，请选择 Gravity 当前已接入的渠道');
 if(typeof v.format!=='string'||!CHANNEL_SELECTABLE_FORMATS[v.channel].includes(v.format as ContentFormat))throw new Error(`渠道与内容形式不匹配：Gravity 当前的${CHANNEL_LABELS[v.channel]}作品支持 ${contentHandoffFormatOptions(v.channel)}。请保留用户原意，先说明限制，不要擅自改换渠道或图文/视频形式。`);
 const list=(key:string,maxItems:number,maxLength:number)=>{
  const list=v[key]??[];if(!Array.isArray(list)||list.length>maxItems||list.some(x=>typeof x!=='string'||!x.trim()||x.length>maxLength))throw new Error('话题或素材构思不完整或过长');
  return list.map(x=>(x as string).trim());
 };
 if(v.mediaKind!=='images'&&v.mediaKind!=='video')throw new Error('请明确图片或视频形式');
 if(v.mediaKind!==contentHandoffMediaKind(v.format as ContentFormat))throw new Error(`内容形式与媒体类型不匹配：${v.format} 必须对应 mediaKind=${contentHandoffMediaKind(v.format as ContentFormat)}。请保留用户原意，不要只改字段绕过校验；改变图文/视频形式须先由用户明确选择。`);
 return {date,channel:v.channel,format:v.format as ContentFormat,topic:text('topic',300),goal:text('goal',1000),title:text('title',200),body:text('body',12000),hashtags:list('hashtags',20,80),coverIdea:text('coverIdea',2000,true),mediaPlan:list('mediaPlan',6,500),mediaKind:v.mediaKind};
}
export function parseContentHandoff(text:string):ContentHandoff|null {
 try {const value=JSON.parse(text);if(value.schema!=='gravity.content-handoff.v1'||typeof value.profileId!=='string'||!value.profileId)return null;
 // 旧工具曾把小红书视频降为 note；只在读取持久化卡片时恢复明确的媒体意图。
 const draft=value.draft?.channel==='xiaohongshu'&&value.draft.format==='note'&&value.draft.mediaKind==='video'
   ? {...value.draft,format:'video_script'} : value.draft;
 return {schema:value.schema,profileId:value.profileId,draft:parseContentHandoffDraft(draft)};}catch{return null;}
}
