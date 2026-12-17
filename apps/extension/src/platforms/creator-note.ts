import { COLLECTION_KEYS, COLLECTION_VERSION, parseVisibleCount, validateCollectionBatch, type CollectionTask } from '../../../../packages/core/src/collection/accounts/collection';
import { verifyXhsCollectionAccount } from './xhs-collection-access';
const iconStarts=['M7.99902 3.83398','M3.18233 10.985','M3.25611 3.91336','M10.8848 14.2322','M8.28672 5.15797'];
function visible(e:Element){for(let n:Element|null=e;n;n=n.parentElement){const s=e.ownerDocument.defaultView!.getComputedStyle(n);if(n.hasAttribute('hidden')||n.getAttribute('aria-hidden')==='true'||s.display==='none'||s.visibility==='hidden')return false;}return true;}
export function readCreatorNote(doc:Document,url:string,task:CollectionTask,currentIdentity:()=>string|null){
  try { verifyXhsCollectionAccount(doc,task.expectedAccountId,currentIdentity()); }
  catch(error) {
    if(error instanceof Error&&error.message.startsWith('尚未读取到创作者当前账号 ID'))throw Error('笔记管理页尚未读取到当前创作者账号 ID；请刷新笔记管理页后重试');
    throw error;
  }
  const location=new URL(url);if(location.origin!=='https://creator.xiaohongshu.com'||location.pathname!=='/new/note-manager')throw Error('请打开笔记管理页');
  const cards=[...doc.querySelectorAll('.note-card')].filter(card=>{if(!visible(card))return false;try{return JSON.parse(card.getAttribute('data-impression')??'{}')?.noteTarget?.value?.noteId===task.noteId;}catch{return false;}});
  if(cards.length!==1)throw Error(`笔记管理页${cards.length ? '找到多个' : '未找到'}目标作品（作品 ID：${task.noteId}）。请在笔记管理页${task.title ? `搜索实际发布标题「${task.title}」或` : ''}滚动至该作品后重试；若作品链接指向另一篇，请从浏览器重新关联正确作品。`);
  const rows=[...cards[0].querySelectorAll('.note-card__row--stats .note-card__stat')].filter(visible);
  if(rows.length!==5||rows.some((row,i)=>!row.querySelector('svg path')?.getAttribute('d')?.startsWith(iconStarts[i])))throw Error('作品统计图标结构变化，无法确认指标含义');
  const indices={likes:2,comments:1,favorites:3};
  const metrics=Object.fromEntries(COLLECTION_KEYS.map(key=>{const values=[...rows[indices[key]].querySelectorAll('span')].filter(visible);return [key,parseVisibleCount(values.length===1?values[0].textContent?.trim()??null:null)];}));
  // 第 1 个图标是「眼睛」:目标笔记卡片上可见的累计观看数。图标顺序已在上面逐个校验。
  const viewValues=[...rows[0].querySelectorAll('span')].filter(visible);
  metrics.views=parseVisibleCount(viewValues.length===1?viewValues[0].textContent?.trim()??null:null);
  const titles = [...cards[0].querySelectorAll('.note-card__title')].filter(visible);
  const title = titles.length === 1 ? titles[0].textContent?.trim() : undefined;
  return validateCollectionBatch({protocolVersion:COLLECTION_VERSION,taskId:task.taskId,batchId:'1',profileId:task.profileId,accountId:task.accountId,publishRecordId:task.publishRecordId,platform:'xiaohongshu',sourceAccountId:task.expectedAccountId,loggedAccountId:task.expectedAccountId,noteId:task.noteId,capturedAt:Date.now(),adapterVersion:'xhs-visible-2',scope:'lifetime',metrics,...(title && title.length <= 200 ? {title} : {})});
}
