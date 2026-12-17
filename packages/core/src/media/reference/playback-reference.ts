import type {Asset} from '../../types';
export interface PlaybackReference {version:1;duration:number;frames:{time:number;filePath:string}[];sheetPath:string;analysis?:string}
export function playbackReference(asset:Asset):PlaybackReference|undefined {
 if(!asset.tags?.includes('reference-playback-frames'))return;
 try{const v=JSON.parse(asset.body??'');if(v.version!==1||!Number.isFinite(v.duration)||v.duration<0||typeof v.sheetPath!=='string'||!Array.isArray(v.frames)||!v.frames.length||v.frames.length>8||v.frames.some((f:any)=>!Number.isFinite(f.time)||f.time<0||typeof f.filePath!=='string'))return;return v;}catch{return;}
}
