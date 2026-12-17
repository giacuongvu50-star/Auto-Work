import { idParserFor, type CollectionTask } from '../accounts/collection';
export type CommentReadTask = CollectionTask & { maxItems: number };
export interface CollectedReaderComment { id:string; author:string; text:string; publishedAt:number|null }
export interface CommentReadResult {
  taskId:string;profileId:string;accountId:string;publishRecordId:string;platform:string;noteId:string;
  loggedAccountId:string;sourceAccountId:string;capturedAt:number;items:CollectedReaderComment[];
  complete:boolean;
}
export function validateCommentTask(raw:unknown):CommentReadTask{
 const t=raw as CommentReadTask;
 if(!t||t.protocolVersion!=='1.0'||!['xiaohongshu','douyin','zhihu','bilibili'].includes(t.platform)||!['taskId','profileId','accountId','publishRecordId','expectedAccountId','noteId'].every(k=>typeof (t as any)[k]==='string'&&(t as any)[k].length>0&&(t as any)[k].length<=200)||!Number.isInteger(t.maxItems)||t.maxItems<1||t.maxItems>60)throw Error('评论读取任务无效，请更新 Gravity');
 const parsers=idParserFor(t.platform);
 if(typeof t.url!=='string'||t.url.length>2048||!parsers||parsers.content(t.url)!==t.noteId)throw Error('评论读取必须使用当前作品的真实详情链接');
 const url=new URL(t.url);if(url.protocol!=='https:'||url.username||url.password)throw Error('作品链接无效');
 return t;
}
export function validateCommentResult(raw:unknown,task:CommentReadTask,now=Date.now()):CommentReadResult{
 const r=raw as CommentReadResult;
 if(!r||!['taskId','profileId','accountId','publishRecordId','platform','noteId'].every(k=>(r as any)[k]===(task as any)[k])||r.loggedAccountId!==task.expectedAccountId||r.sourceAccountId!==task.expectedAccountId)throw Error('评论来源与当前账号或作品不一致');
 if(!Number.isFinite(r.capturedAt)||Math.abs(now-r.capturedAt)>5*60_000||!Array.isArray(r.items)||r.items.length>task.maxItems||typeof r.complete!=='boolean')throw Error('评论读取结果过期或格式不完整');
 const ids=new Set<string>();for(const item of r.items){if(!item||typeof item.id!=='string'||!item.id||item.id.length>200||ids.has(item.id)||typeof item.author!=='string'||item.author.length>160||typeof item.text!=='string'||!item.text.trim()||item.text.length>2000||(item.publishedAt!==null&&(!Number.isFinite(item.publishedAt)||item.publishedAt>now+60_000)))throw Error('评论原话格式不完整');ids.add(item.id);}
 if(!r.items.length&&!r.complete)throw Error('尚未读到可确认的评论，不能判断为零条');
 return r;
}
