import type { ContentVariant, GeneratedContent, PlanTask } from '../../types';

/** Output pages, never the number of input materials. */
export interface CreativeImageBrief {
  count: number;
  cover: boolean;
  sourceVariantId?: string;
  pageDirections: string[];
  coverIdea?: string;
}
export function creativeImageBrief(task: Pick<PlanTask, 'topic'|'goal'|'angle'>, content?: GeneratedContent|null): CreativeImageBrief|undefined {
  // Adopted layout variants used to omit mediaPlan. Keep the original page brief available.
  const source: ContentVariant|undefined = content?.variants.find(v=>v.mediaKind!=='video'&&v.mediaPlan?.length);
  if(source?.mediaPlan?.length){
    if(source.mediaPlan.length>20)throw Error('本次图片超过20张，请先拆成多条任务，不能静默减少张数');
    return {count:source.mediaPlan.length,cover:!!source.coverIdea||/封面/.test(source.mediaPlan[0]),sourceVariantId:source.id,pageDirections:source.mediaPlan.map(s=>s.slice(0,1500)),coverIdea:source.coverIdea?.slice(0,1500)};
  }
  const text=[task.topic,task.angle,task.goal].filter(Boolean).join('\n');
  const match=text.match(/(?:共|总共|总计|配图[：:为]?|生成|制作)\s*(\d{1,2}|[一二三四五六七八九十])\s*张(?:配图|图片|图文|图|成品)?/);
  if(!match)return undefined;
  const count=Number(match[1])||'一二三四五六七八九十'.indexOf(match[1])+1;
  if(count<1||count>20)throw Error('本次图片张数需为1至20张，请先调整任务要求');
  return {count,cover:!/不(?:需要|要|含)封面/.test(text),pageDirections:[]};
}
