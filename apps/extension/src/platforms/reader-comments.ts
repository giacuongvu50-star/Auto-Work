import type { CommentReadResult, CommentReadTask, CollectedReaderComment } from '../../../../packages/core/src/collection/comments/comment-collection';
import { visible } from './dom';
import { readXiaohongshu } from './xiaohongshu';
import { readDouyin } from './douyin';
export function commentPageBarrier(doc:Document,url:string):string|null{
 const text=doc.body?.innerText??doc.body?.textContent??'';
 if(/captcha|\/verify(?:\/|\?)/i.test(url)||/为了你的账号安全|请完成安全验证|请完成下方验证|拖动滑块|安全验证中/.test(text))return '平台要求安全验证。已保留作品页面，请在浏览器完成验证后恢复自动更新';
 if(/\/(?:login|signin)(?:\/|\?|$)/.test(url)||/扫码登录|验证码登录/.test(text))return '浏览器尚未登录。已保留作品页面，请登录本人账号后恢复自动更新';
 return null;
}
/** Read only comment rows within the verified work, never arbitrary paragraph/list elements. */
export async function readVisibleReaderComments(doc:Document,url:string,task:CommentReadTask,identity?:()=>string|null):Promise<CommentReadResult>{
 const barrier=commentPageBarrier(doc,url);if(barrier)throw Error(barrier);
 const proof=task.platform==='xiaohongshu'?readXiaohongshu(doc,url,task):readDouyin(doc,url,task,identity);
 const candidates=task.platform==='xiaohongshu'?[...doc.querySelectorAll('#noteContainer, .note-container')].filter(visible):[...doc.querySelectorAll('[data-e2e="detail-video-info"][data-e2e-aweme-id]')].filter(e=>e.getAttribute('data-e2e-aweme-id')===task.noteId&&visible(e)).map(e=>e.closest('[data-e2e="video-detail"]'));
 const work=candidates.length===1?candidates[0]:null;
 if(!work)throw Error('作品详情尚未就绪');
 const containers=[...work.querySelectorAll(task.platform==='xiaohongshu'?'.comments-container, .comment-list, .note-comment':'[data-e2e="comment-list"], [data-e2e="comment-list-container"]')].filter(visible);
 const roots=containers.filter(c=>!containers.some(p=>p!==c&&p.contains(c)));
 if(roots.length>1)throw Error('无法唯一确认这条作品的评论区');
 const root=roots[0];
 if(!root){
  const zero=proof.metrics.comments?.value===0&&proof.metrics.comments?.precision==='exact';
  if(zero)return {...proof,items:[],complete:true};
  const trigger=task.platform==='xiaohongshu'?work.querySelector<HTMLElement>('.chat-wrapper, .comment-wrapper, [data-type="comment"]'):work.querySelector<HTMLElement>('[data-e2e="video-comment-icon-container"]');
  if(trigger&&visible(trigger))trigger.click();
  throw Error('评论区尚未展开或页面结构已变化');
 }
 const rows=[...root.querySelectorAll(task.platform==='xiaohongshu'?'.comment-item, [data-comment-id], .note-comment-item':'[data-e2e="comment-item"], [data-comment-id]')].filter(visible);
 const items:CollectedReaderComment[]=[],seen=new Set<string>();
 for(const row of rows){
  const body=row.querySelector(task.platform==='xiaohongshu'?'.comment-text, .content, .comment-content':'[data-e2e="comment-text"], [data-e2e="comment-content"]');
  if(!body||!visible(body))continue;
  const text=body.textContent?.trim()??'';if(!text||text.length>2000)continue;
  const author=row.querySelector('.author-name, .user-name, .nickname, [data-e2e="comment-user-name"]')?.textContent?.trim().slice(0,160)??'';
  const raw=row.getAttribute('data-comment-id')||row.getAttribute('data-id')||row.id;
  const hash=raw?null:await crypto.subtle.digest('SHA-256',new TextEncoder().encode(author+'\n'+text));
  const id=raw||'text:'+Array.from(new Uint8Array(hash!)).map(n=>n.toString(16).padStart(2,'0')).join('');
  if(seen.has(id)||id.length>200)continue;seen.add(id);
  const date=row.querySelector('time[datetime]')?.getAttribute('datetime');const timestamp=date?Date.parse(date):NaN;
  items.push({id,author,text,publishedAt:Number.isFinite(timestamp)?timestamp:null});if(items.length>=task.maxItems)break;
 }
 const ended=[...root.querySelectorAll('.end-container, .no-more, [data-e2e="comment-list-end"]')].some(e=>visible(e)&&/没有更多评论|没有更多了/.test(e.textContent??''));
 const complete=(items.length>0&&ended)||proof.metrics.comments?.precision==='exact'&&proof.metrics.comments.value===items.length;
 if(!items.length&&!complete)throw Error('评论区已打开，但未读到可确认的原话；不会当作零评论');
 return {...proof,items,complete};
}
