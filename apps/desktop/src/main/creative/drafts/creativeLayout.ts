import type { CreativePlan, CreativeKind } from '@gravity/core';
export interface CreativeSize {width:number;height:number;textHeavy:boolean}
/** 先在真实素材尺寸上做保守排版，避免把长截图缩成不可读的细条。 */
export function fitCreativePlan(plan:CreativePlan,sizes:Map<string,CreativeSize>,kind:CreativeKind):{plan:CreativePlan;notes:string[]} {
 const next=structuredClone(plan),notes:string[]=[],used=new Map<string,number>();
 for(const shot of next.shots){
  const size=sizes.get(shot.assetId),seen=used.get(shot.assetId)??0;used.set(shot.assetId,seen+1);
  if(size?.textHeavy&&size.height/size.width>1.8&&shot.framing===undefined){
   shot.framing=seen?'middle':'top';
   if(!shot.caption.includes('局部截图'))shot.caption=shot.caption.slice(0,44)+' · 局部截图';
   notes.push(`“${shot.heading}”已放大${seen?'中部':'顶部'}截图，保留原素材供核对`);
  }
 }
 if(kind==='video'&&!next.aspect){
  const wide=next.shots.filter(s=>{const size=sizes.get(s.assetId);return size&&(s.framing&&s.framing!=='full'?size.width/(size.height/3):size.width/size.height)>.8;}).length;
  next.aspect=wide>=next.shots.length/2?'square':'portrait';
  notes.push(next.aspect==='square'?'已采用方形画幅，减少横向截图周围留白':'已采用竖屏画幅，保留主体高度');
 }
 return {plan:next,notes};
}
