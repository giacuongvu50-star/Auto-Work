import { cleanupReferenceFiles } from '../../research/references/referenceCleanup';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {checkedAssetPath} from '../../assets/library/assetOpen';
import {runVideoEncoder} from '../video/explainerRender';
const pending=new Map<string,Promise<void>>();
/** 保留原视频，另存 Chromium 可播放的预览；不同任务引用同一文件时复用缓存。 */
export async function referenceVideoPreview(root:string,path:string,check:()=>void):Promise<string>{
 const source=await checkedAssetPath(root,path);check();
 const hash=createHash('sha256').update(readFileSync(source)).digest('hex');
 const dir=join(root,'reference-previews'),output=join(dir,hash+'.webm'),key=root+':'+hash;
 if(!existsSync(output)){
  let work=pending.get(key);
  if(!work){work=(async()=>{
   mkdirSync(dir,{recursive:true});const partial=hash+'.partial.webm';
   try{await runVideoEncoder(['-i',source,'-vf','scale=640:-2,fps=30','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-b:v','0','-crf','38','-c:a','libopus',partial],dir);check();renameSync(join(dir,partial),output);}
   finally{await cleanupReferenceFiles([join(dir,partial)]);}
  })().finally(()=>pending.delete(key));pending.set(key,work);}
  await work;
 }
 check();return checkedAssetPath(root,output);
}
