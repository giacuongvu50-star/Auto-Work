import type { PlanTask, Profile, Strategy } from '../../types';
/** Independent work shares creative pipelines, but has no plan, strategy or publishing date. */
export const creationScope = (profileId: string) => `creation:${profileId}`;
export const isIndependentCreation = (task: Pick<PlanTask, 'planId'>) => task.planId?.startsWith('creation:') === true;
export function independentStrategy(profile: Profile): Strategy {
 const base = {id: creationScope(profile.id), profileId: profile.id, channelPriority: [], goals30d: [], cadence: [], createdAt: 0};
 return profile.kind === 'product' ? {...base, kind:'product', positioning:'按用户本次创作要求制作', personas:[], sellingPoints:[], topicDirections:[]} : {...base, kind:'personal', trackName:'自主创作', persona:'', differentiation:'', benchmarks:[], contentPillars:[]};
}

export function isDefaultCreationTitle(title:string):boolean {
 return /^(未命名|自主)(文案|图片|视频|视频脚本)$/.test(title.trim());
}
export function creationTitleFromIntent(intent:string):string {
 const line=intent.trim().split(/[\n。！？!?]/u).find(line=>line.trim())??'';
 return Array.from(line.replace(/^(请帮我|我想要|帮我|我想|请)(\s*)/u,'').replace(/\s+/g,' ').trim()).slice(0,32).join('');
}
