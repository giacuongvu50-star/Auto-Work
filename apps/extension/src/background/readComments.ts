import { validateCommentTask,validateCommentResult,type CommentReadTask,type CommentReadResult } from '../../../../packages/core/src/collection/comments/comment-collection';
import { readDouyinSelfIdentity } from './douyin-self-identity';
let busy=false;
async function bounded<T>(promise:Promise<T>,ms=3000):Promise<T>{let timer:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('作品页面响应超时')),ms);})]);}finally{clearTimeout(timer);}}
export async function readCommentsTab(raw:CommentReadTask):Promise<CommentReadResult>{
 const task=validateCommentTask(raw);if(!['xiaohongshu','douyin'].includes(task.platform))throw Error('此渠道评论请使用 Gravity 内置浏览器');if(busy)throw Error('另一条作品的评论正在读取');busy=true;
 let tabId:number|undefined,windowId:number|undefined;
 try{
  if(tabId===undefined){
   // Own the window: tabs.create() can join a temporary metrics window that another reader closes.
   const workspace=await chrome.windows.create({url:task.url,focused:false,state:'minimized'});
   windowId=workspace.id;
   const tabs=workspace.id===undefined?[]:await chrome.tabs.query({windowId:workspace.id});
   tabId=tabs.find(t=>t.id!==undefined)?.id;
  }
  if(tabId===undefined)throw Error('无法打开作品评论页面');
  let last='作品页面尚未加载',verifiedDouyinId:string|null=null,identityAttempted=false;
  const deadline=Date.now()+50_000;
  for(let i=0;i<25&&Date.now()<deadline;i++){
   try{
    const answer=await bounded(chrome.tabs.sendMessage(tabId,{type:'READ_READER_COMMENTS',task,verifiedDouyinId})) as {result?:CommentReadResult;error?:string};
    if(answer.result)return validateCommentResult(answer.result,task);
    last=answer.error??last;
    if(/安全验证|尚未登录|账号.*不一致/.test(last)){break;}
    if(task.platform==='douyin'&&!verifiedDouyinId&&!identityAttempted&&i>=4){identityAttempted=true;verifiedDouyinId=await bounded(readDouyinSelfIdentity(12_000),14_000);if(verifiedDouyinId&&verifiedDouyinId!==task.expectedAccountId){last='浏览器登录账号与当前作品账号不一致';break;}}
   }catch(error){
    const detail=error instanceof Error?error.message:String(error);
    if(/No tab with id|tab was closed/i.test(detail)){last='评论读取页已关闭，请恢复自动更新重试';break;}
    last='作品页面未连接，请更新插件并刷新该作品页';
   }
   await new Promise(r=>setTimeout(r,800));
  }
  throw Error(last);
 }finally{busy=false;if(windowId!==undefined)await chrome.windows.remove(windowId).catch(()=>{});else if(tabId!==undefined)await chrome.tabs.remove(tabId).catch(()=>{});}
}
