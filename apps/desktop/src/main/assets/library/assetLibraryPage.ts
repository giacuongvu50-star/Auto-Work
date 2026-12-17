import type {Asset,AssetKind} from '@gravity/core';
export interface AssetPageOptions {kind?:AssetKind;query?:string;type?:string;libraryOnly?:string;cursor?:string}
/** 先排除内部想法记录再分页，避免空页和数量不一致。原始记录仍供创作流程读取。 */
export function assetLibraryPage(assets:Asset[],options:AssetPageOptions) {
 const query=(options.query??'').trim().toLowerCase();
 const rows=assets.filter(a=>{
  const matches=options.type==='image'?['image','screenshot'].includes(a.type):options.type==='video'?a.type==='video':options.type==='document'?!['image','screenshot','video'].includes(a.type):true;
  return matches&&!(options.libraryOnly==='1'&&a.tags.includes('task-creative-intent'))&&[a.title,a.body,...a.tags].join(' ').toLowerCase().includes(query);
 });
 const start=Math.max(0,Number(options.cursor)||0);
 return {assets:rows.slice(start,start+60),total:rows.length,nextCursor:start+60<rows.length?String(start+60):null};
}
