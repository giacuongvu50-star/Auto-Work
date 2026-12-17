import type { Asset, CreativeKind } from '@gravity/core';
export const documentSelectionTag=(kind:CreativeKind)=>`creative-document-selection:${kind}`;
export const creativeDocument=(a:Asset)=>a.source!=='reference'&&a.type==='text'&&a.tags?.includes('导入文档');
export function readDocumentSelection(assets:Asset[],taskId:string,kind:CreativeKind):string[]{
  const records=assets.filter(a=>a.taskId===taskId&&(a.tags?.includes(documentSelectionTag(kind))||a.tags?.includes(`creative-material-selection:${kind}`))).sort((a,b)=>b.createdAt-a.createdAt);
  const record=records.find(a=>{try{const raw=JSON.parse(a.body??'');return a.tags.includes(documentSelectionTag(kind))||Array.isArray(raw.documents);}catch{return false;}});
  if(!record)return [];
  try{const raw=JSON.parse(record.body??'');const ids=Array.isArray(raw)?raw:raw.documents;if(Array.isArray(ids)&&ids.length<=4&&ids.every(id=>typeof id==='string'))return [...new Set(ids)];}catch{/* 旧记录异常时不扩大引用范围 */}
  return [];
}
export function validateDocumentSelection(ids:unknown,assets:Asset[]):string[]{
  if(!Array.isArray(ids)||ids.length>4||ids.some(id=>typeof id!=='string')||new Set(ids).size!==ids.length)throw Error('最多引用 4 份不同的文档。');
  if(ids.some(id=>!assets.some(a=>a.id===id&&creativeDocument(a)&&a.body?.trim())))throw Error('文档已不可用或未提取到文字，请重新选择。');
  return ids;
}
export function documentEvidence(assets:Asset[],taskId:string,kind:CreativeKind){
  return validateDocumentSelection(readDocumentSelection(assets,taskId,kind),assets).map(id=>{
    const a=assets.find(a=>a.id===id)!;
    return {id,title:a.title,text:a.body!.slice(0,12000),limits:[...a.tags.filter(t=>!['导入文档','PPTX','DOCX','PDF','TXT','MD'].includes(t)),...(a.body!.length>12000?['本次仅引用前 12,000 字']:[])]};
  });
}
