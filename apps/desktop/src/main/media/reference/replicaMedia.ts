import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ReplicaOptions, ReplicaShot } from '@gravity/core';
import { videoEncoderPath } from '../video/videoEncoderPath';
import { runVideoEncoder } from '../video/explainerRender';
import { renderCreativeHtml } from './referenceCreativeRender';
import { synthesizeNarration } from '../video/explainerSpeech';
export const replicaHash=(path:string)=>createHash('sha256').update(readFileSync(path)).digest('hex');
export async function probeReplicaVideo(path:string):Promise<{duration:number;hasAudio:boolean}> {
  return new Promise((resolve,reject)=>{
    const child=spawn(videoEncoderPath(),['-hide_banner','-i',path],{windowsHide:true});let output='';
    const timer=setTimeout(()=>child.kill(),15000);
    child.stderr.on('data',b=>{output=(output+String(b)).slice(-24000);});
    child.once('error',e=>{clearTimeout(timer);reject(e);});
    child.once('close',()=>{clearTimeout(timer);const m=output.match(/Duration: (\d+):(\d+):([\d.]+)/);const duration=m?+m[1]*3600 + +m[2]*60 + +m[3]:0;
      if(!duration||duration>300||!output.includes('Video:'))reject(Error('无法读取有效视频或时长超过5分钟'));else resolve({duration,hasAudio:/Stream .*Audio:/.test(output)});
    });
  });
}
export async function analysisReplicaMedia(source:string,dir:string,start?:number,end?:number):Promise<string> {
  mkdirSync(dir,{recursive:true});
  const out=join(dir,'analysis.mp4');
  await runVideoEncoder([...(start===undefined?[]:['-ss',String(start)]),'-i',source,...(end===undefined?[]:['-t',String(end-(start??0))]),'-map','0:v:0','-map','0:a:0?','-vf',"scale=640:640:force_original_aspect_ratio=decrease,scale='max(2,trunc(iw/2)*2)':'max(2,trunc(ih/2)*2)'",'-r','24','-c:v','libx264','-preset','fast','-crf','28','-maxrate','320k','-bufsize','640k','-c:a','aac','-b:a','64k','-movflags','+faststart','analysis.mp4'],dir);
  if(statSync(out).size>7_000_000)throw Error('参考片段过大，请缩短视频后重新导入');return out;
}
export async function generationReplicaMedia(source:string,dir:string,shot:ReplicaShot) {
  mkdirSync(dir,{recursive:true});const duration=Math.max(2,shot.end-shot.start);
  await runVideoEncoder(['-ss',String(shot.start),'-i',source,'-t',String(duration),'-an','-vf',`trim=duration=${shot.end-shot.start},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=2,scale=720:720:force_original_aspect_ratio=decrease,scale='max(2,trunc(iw/2)*2)':'max(2,trunc(ih/2)*2)',pad=max(288\\,iw):max(288\\,ih):(ow-iw)/2:(oh-ih)/2`,'-r','24','-c:v','libx264','-preset','fast','-crf','23','-pix_fmt','yuv420p','-movflags','+faststart','reference.mp4'],dir);
  const path=join(dir,'reference.mp4'),actual=await probeReplicaVideo(path);
  if(Math.abs(actual.duration-duration)>.15||statSync(path).size>20*1024*1024)throw Error('生成参考片段未通过检查');
  return {path,sha256:replicaHash(path)};
}
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
/** Stable per-shot render; source stays untouched. Output always has a normalized audio stream. */
export async function renderReplicaShot(source:string,generated:string|undefined,shot:ReplicaShot,options:ReplicaOptions,dir:string,key:string|null) {
  mkdirSync(dir,{recursive:true});
  const duration=shot.end-shot.start,width=options.aspect==='9:16'?720:1280,height=options.aspect==='9:16'?1280:720;
  const base=options.mode==='edit'?source:generated;if(!base)throw Error('此镜头还没有生成结果');
  const meta=await probeReplicaVideo(base),original=await probeReplicaVideo(source);
  const scale=options.mode==='edit'?1:duration/meta.duration;
  let audio:string|undefined,audioStart=0,audioScale=1;
  if(options.audio==='original'){if(!original.hasAudio)throw Error('原片没有音轨，请选择静音或重新配音');audio=source;audioStart=shot.start;}
  if(options.audio==='generated'){if(!meta.hasAudio)throw Error('生成镜头没有声音，请选择其他声音方式');audio=base;audioScale=meta.duration/duration;}
  if(options.audio==='narration'){
    if(!key)throw Error('重新配音需要配置 MiniMax 密钥');if(!shot.target.dialogue.trim())throw Error('请先填写这个镜头的配音文字');
    const speechPath=join(dir,'narration.mp3'),speechMeta=join(dir,'narration.json');let speechDuration:number;
    if(existsSync(speechPath)&&existsSync(speechMeta))speechDuration=JSON.parse(readFileSync(speechMeta,'utf8')).duration;
    else {const speech=await synthesizeNarration(key,shot.target.dialogue,options.voice);writeFileSync(speechPath,speech.audio);writeFileSync(speechMeta,JSON.stringify({duration:speech.duration}));speechDuration=speech.duration;}
    if(speechDuration>duration+.1)throw Error(`配音需 ${speechDuration.toFixed(1)} 秒，超过本镜 ${duration.toFixed(1)} 秒；请精简文字，避免截断对白`);
    audio=speechPath;
  }
  const filters=[`[0:v]setpts=${scale}*(PTS-STARTPTS),scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=1[v]`];
  const args=[...(options.mode==='edit'?['-ss',String(shot.start)]:[]),'-i',base];
  if(audio)args.push('-ss',String(audioStart),'-i',audio);else args.push('-f','lavfi','-i','anullsrc=r=48000:cl=stereo');
  const tempos:number[]=[];let tempo=audioScale;while(tempo>2){tempos.push(2);tempo/=2;}while(tempo<.5){tempos.push(.5);tempo/=.5;}tempos.push(tempo);
  filters.push(`[1:a]asetpts=PTS-STARTPTS,${tempos.map(v=>`atempo=${v}`).join(',')},apad,atrim=duration=${duration},aresample=48000[a]`);
  let video='[v]';
  if(shot.target.subtitle.trim()){
    const bandHeight=Math.round(height*.15);
    const png=await renderCreativeHtml(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'"><style>html,body{margin:0;background:#111;color:white;font:32px 'PingFang SC','Microsoft YaHei',sans-serif}main{height:${bandHeight}px;box-sizing:border-box;padding:14px 32px;display:flex;align-items:center;justify-content:center}p{margin:0;max-height:${bandHeight-28}px;overflow:hidden;line-height:1.35;text-align:center;overflow-wrap:anywhere}</style><main><p>${escape(shot.target.subtitle)}</p></main>`,dir,'subtitle',width,bandHeight);
    args.push('-loop','1','-i',png);filters.push(`[v][2:v]overlay=0:${height-bandHeight}:shortest=1[out]`);video='[out]';
  }
  await runVideoEncoder([...args,'-filter_complex',filters.join(';'),'-map',video,'-map','[a]','-t',String(duration),'-c:v','libx264','-preset','fast','-crf','22','-pix_fmt','yuv420p','-c:a','aac','-ar','48000','-ac','2','-movflags','+faststart','result.mp4'],dir);
  const output=join(dir,'result.mp4'),actual=await probeReplicaVideo(output);
  if(Math.abs(actual.duration-duration)>.15||!actual.hasAudio)throw Error('镜头输出时长或音轨校验失败');return output;
}
export async function composeReplicaMedia(files:string[],dir:string,durations?:number[]) {
  if(durations&&(durations.length!==files.length||durations.some(d=>!Number.isFinite(d)||d<=0)))throw Error('镜头时长无效');
  mkdirSync(dir,{recursive:true});
  // Copy names under our own directory, never interpolate user paths into concat syntax.
  const {copyFileSync}=await import('node:fs');
  files.forEach((p,i)=>copyFileSync(p,join(dir,`shot-${i}.mp4`)));
  // Explicit offsets prevent frame rounding and AAC padding from accumulating across shots.
  writeFileSync(join(dir,'clips.txt'),files.map((_,i)=>`file 'shot-${i}.mp4'${durations?`\nduration ${durations[i]}`:''}`).join('\n'));
  await runVideoEncoder(['-f','concat','-safe','1','-i','clips.txt',...(durations?['-t',String(durations.reduce((a,b)=>a+b,0)),'-r','30','-c:v','libx264','-preset','fast','-crf','22','-af','aresample=async=1:first_pts=0','-c:a','aac','-ar','48000','-ac','2']:['-c','copy']),'-movflags','+faststart','final.mp4'],dir);
  return join(dir,'final.mp4');
}
