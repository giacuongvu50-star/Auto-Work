import type { Asset } from '@gravity/core';
export function assetDisposition(asset:Asset,assets:Asset[],paths:string[]){
 if(asset.tags?.some(tag=>/^(trial|preview|presenter-preview)$/.test(tag)))return '试样';
 if(asset.filePath&&paths.includes(asset.filePath))return '本次采用';
 const page=asset.tags?.find(t=>t.startsWith('media-page:'));
 const variant=asset.tags?.find(t=>t.startsWith('variant:'));
 if(page&&assets.some(a=>a.taskId===asset.taskId&&a.tags?.includes(page)&&a.tags?.find(t=>t.startsWith('variant:'))===variant&&a.createdAt>asset.createdAt))return '旧版备选';
 return '备选';
}
export function reorderPaths(paths:string[],from:number,to:number){if(from<0||to<0||from>=paths.length||to>=paths.length)return paths;const next=[...paths];const [item]=next.splice(from,1);next.splice(to,0,item);return next;}
