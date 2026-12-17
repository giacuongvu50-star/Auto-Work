import { randomUUID } from 'node:crypto';
import { idParserFor, type MediaAccount, type PublishRecord } from '@gravity/core';
import { validateCommentResult, type CommentReadTask, type CommentReadResult } from '../../../../../packages/core/src/collection/comments/comment-collection';
export interface CommentScope {profileId:string;account:MediaAccount;record:PublishRecord;check:()=>void|Promise<void>}
type Scope = CommentScope;
export class CommentCollector {
 private send:((m:unknown)=>void)|null=null;
 private capable=false;
 private busy=false;
 private generation=0;
 private pending:{taskId:string;resolve:(r:unknown)=>void;reject:(e:Error)=>void}|null=null;
 connect(send:(m:unknown)=>void){this.disconnect();this.send=send;}
 disconnect(){this.generation++;this.send=null;this.capable=false;this.pending?.reject(Error('浏览器连接已断开，评论更新稍后重试'));}
 receive(raw:unknown){const m=raw as {type?:string;version?:number;taskId?:string;result?:unknown;error?:string};if(m?.type==='COMMENT_CAPABILITIES'&&m.version===1&&this.send)this.capable=true;if(m?.type==='COMMENT_RESULT'&&m.taskId===this.pending?.taskId){if(m.error)this.pending!.reject(Error(String(m.error).slice(0,500)));else this.pending!.resolve(m.result);}}
 async read(scope:Scope):Promise<CommentReadResult>{
  if(!this.send||!this.capable)throw Error('请在设置中连接并更新 Gravity 浏览器插件，自动评论读取需要新版插件');
  if(this.busy)throw Error('正在读取其他作品的评论，请稍候');
  const {account,record,profileId}=scope,parsers=idParserFor(record.channel);
  const expectedAccountId=parsers?.account(account.profileUrl),noteId=parsers?.content(record.url);
  if(record.profileId&&record.profileId!==profileId||account.profileId!==profileId||account.autoDisabled||account.channel!==record.channel||record.accountId&&record.accountId!==account.id||!expectedAccountId||!noteId)throw Error('请先在账号与渠道确认作品所属账号和本人主页');
  this.busy=true;const generation=this.generation;
  const task:CommentReadTask={protocolVersion:'1.0',taskId:randomUUID(),profileId,accountId:account.id,publishRecordId:record.id,platform:record.channel,expectedAccountId,noteId,url:record.url,maxItems:60};
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{await scope.check();if(generation!==this.generation||!this.send)throw Error('浏览器连接已变化');const raw=await new Promise<unknown>((resolve,reject)=>{this.pending={taskId:task.taskId,resolve,reject};timer=setTimeout(()=>reject(Error('评论读取超时，请检查浏览器中保留的作品页面')),75_000);this.send!({type:'COMMENT_READ',task});});
   await scope.check();if(generation!==this.generation||!this.send)throw Error('浏览器连接已变化，本次评论未采用');return validateCommentResult(raw,task);
  }finally{clearTimeout(timer);this.pending=null;this.busy=false;}
 }
}
let reader:((scope:Scope)=>Promise<CommentReadResult>)|null=null;
export function useCommentReader(next:(scope:Scope)=>Promise<CommentReadResult>){reader=next;}
export async function readCommentsViaExtension(scope:Scope){if(!reader)throw Error('评论读取服务尚未就绪，请重启 Gravity');return reader(scope);}
