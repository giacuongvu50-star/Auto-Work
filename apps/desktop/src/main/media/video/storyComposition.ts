import type { Asset } from '@gravity/core';
import type { MediaJob } from '../usage/mediaQueue';
/** Only saved, non-placeholder clips owned by this task can enter composition. */
export function storyAssets(job:MediaJob|undefined,assets:Asset[]):Asset[] {
 if(!job||job.kind!=='video'||job.scope!=='story'||job.pages.length<2||job.pages.length>6||job.pages.some(p=>p.state!=='succeeded'||!p.result?.assetId||p.result.placeholder))throw new Error('请先完成当前故事的全部分镜，不能拼接占位视频');
 return [...job.pages].sort((a,b)=>a.index-b.index).map(page=>{
  const asset=assets.find(a=>a.id===page.result!.assetId&&a.taskId===job.taskId&&a.type==='video'&&!a.tags?.includes('placeholder'));
  if(!asset)throw new Error('分镜素材不属于当前任务或已移除');
  return asset;
 });
}
