import type {Asset,ContentVariant} from '../../types';
/** 只返回与当前正文一致且最终验收通过的自有成品。 */
export function adoptedCreativeAssets(assets:Asset[],taskId:string,variant:ContentVariant|undefined):Asset[]{
 const prefix=['参考制作单：','自主创作方案：'].find(p=>variant?.notes?.startsWith(p));
 if(!prefix||!variant?.notes)return [];
 const id=variant.notes.slice(prefix.length),draft=assets.find(a=>a.id===id&&a.taskId===taskId&&a.tags?.includes('creative-draft'));
 try{if(JSON.parse(draft?.body??'{}').plan?.body!==variant.body)return [];}catch{return [];}
 const outputs=assets.filter(a=>a.taskId===taskId&&a.filePath&&!a.deletedAt&&a.source!=='reference'&&a.tags?.includes('creative-output')&&a.tags.includes('brief:'+id)&&!a.tags.includes('placeholder')).filter(a=>{
  const review=assets.filter(r=>r.taskId===taskId&&r.tags?.includes('creative-review')).sort((a,b)=>b.createdAt-a.createdAt).find(r=>{try{return JSON.parse(r.body??'{}').outputId===a.id;}catch{return false;}});
  try{return JSON.parse(review?.body??'{}').accepted===true;}catch{return false;}
 });
 return outputs.flatMap(output=>{
  try {
   const pages=JSON.parse(output.body??'{}').pages;
   if(!pages)return [output];
   const plan=JSON.parse(draft!.body!).plan;
   if(!Array.isArray(pages)||pages.length!==plan.imageDelivery?.count||pages[0]?.assetId!==output.id||new Set(pages.map(p=>p.assetId)).size!==pages.length)return [];
   const resolved=pages.map(p=>assets.find(a=>a.id===p.assetId&&a.taskId===taskId&&a.type==='image'&&a.tags?.includes('creative-output')&&(a.id===output.id||a.tags.includes('series:'+id))&&a.filePath&&!a.deletedAt&&!a.tags.includes('placeholder')));
   return resolved.every(Boolean)?resolved as Asset[]:[];
  }catch{return [];}
 });
}
