import type { Asset } from '../../types';
export const CREATIVE_INTENT_TAG='task-creative-intent';
export function readCreativeIntent(assets:Asset[],profileId:string,taskId:string):string {
  return assets.filter(a=>!a.deletedAt&&a.profileId===profileId&&a.taskId===taskId&&a.tags?.includes(CREATIVE_INTENT_TAG)).sort((a,b)=>b.createdAt-a.createdAt)[0]?.body??'';
}
