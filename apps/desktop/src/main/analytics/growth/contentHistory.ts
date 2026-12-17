import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ContentVariant, GeneratedContent } from '@gravity/core';
export interface CopyRevision { id:string; profileId:string; contentId:string; variantId:string; savedAt:number; taskId?:string; reason?:"edit"|"regenerate"; title:string; body:string; hashtags:string[] }
/** History is local to this installation and profile; submitted payloads remain immutable. */
export class ContentHistory {
 constructor(private file:string) {}
 private read():CopyRevision[] {
  if(!existsSync(this.file))return [];
  const rows=JSON.parse(readFileSync(this.file,'utf8'));
  if(!Array.isArray(rows)||rows.some(row=>typeof row?.id!=='string'||typeof row.profileId!=='string'||typeof row.contentId!=='string'||typeof row.variantId!=='string'||typeof row.title!=='string'||typeof row.body!=='string'||!Array.isArray(row.hashtags)||!row.hashtags.every((tag:unknown)=>typeof tag==='string')))throw new Error('文案历史记录读取失败，请保留文件并检查后再保存');
  return rows;
 }
 list(profileId:string,contentId:string,taskId?:string){return this.read().filter(row=>row.profileId===profileId&&(row.contentId===contentId||taskId&&row.taskId===taskId&&row.reason==='regenerate')).reverse();}
 capture(profileId:string,content:GeneratedContent,next:ContentVariant[],reason:"edit"|"regenerate"="edit") {
  let rows=this.read(),changed=false;
  for(const previous of content.variants){
   const replacement=next.find(v=>v.id===previous.id);
   if(replacement && previous.title===replacement.title&&previous.body===replacement.body&&JSON.stringify(previous.hashtags)===JSON.stringify(replacement.hashtags))continue;
   const history=rows.filter(row=>row.profileId===profileId&&row.contentId===content.id&&row.variantId===previous.id);
   const last=history.at(-1);
   if(last && last.reason===reason && last.title===previous.title&&last.body===previous.body&&JSON.stringify(last.hashtags)===JSON.stringify(previous.hashtags))continue;
   rows.push({id:randomUUID(),profileId,contentId:content.id,variantId:previous.id,savedAt:Date.now(),taskId:content.taskId,reason,title:previous.title,body:previous.body,hashtags:[...previous.hashtags]});
   const expired=new Set(history.slice(0,Math.max(0,history.length-19)).map(row=>row.id));
   rows=rows.filter(row=>!expired.has(row.id));changed=true;
  }
  if(!changed)return;
  mkdirSync(dirname(this.file),{recursive:true});writeFileSync(this.file+'.tmp',JSON.stringify(rows),{mode:0o600});renameSync(this.file+'.tmp',this.file);
 }
}
