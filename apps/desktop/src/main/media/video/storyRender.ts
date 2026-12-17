import { videoEncoderPath } from './videoEncoderPath';
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runVideoEncoder } from './explainerRender';

export function clipMetadata(path: string): Promise<{seconds:number;audio:boolean}> {
  return new Promise((resolve,reject)=>execFile(videoEncoderPath(),['-hide_banner','-i',path],{windowsHide:true,timeout:30000,maxBuffer:128*1024},(_error,_stdout,stderr)=>{
    const match=/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
    const seconds=match?Number(match[1])*3600+Number(match[2])*60+Number(match[3]):0;
    if(!Number.isFinite(seconds)||seconds<=0||seconds>60||!/Stream[^\n]*Video:/.test(stderr))return reject(new Error('分镜视频无效或时长异常，请检查该片段'));
    resolve({seconds,audio:/Stream[^\n]*Audio:/.test(stderr)});
  }));
}
/** Normalize mixed provider outputs before joining; retain native audio, fill silence only when absent. */
export async function renderStoryVideo(paths:string[],dir:string,portrait:boolean,ultra:boolean) {
  if(paths.length<2||paths.length>6)throw new Error('故事需要 2–6 个已完成分镜');
  const width=portrait?(ultra?1440:720):(ultra?2560:1280),height=portrait?(ultra?2560:1280):(ultra?1440:720);
  let durationSec=0;
  for(const [i,path] of paths.entries()) {
    const meta=await clipMetadata(path);durationSec+=meta.seconds;
    await runVideoEncoder(['-i',path,...(meta.audio?[]:['-f','lavfi','-i','anullsrc=channel_layout=stereo:sample_rate=48000']),
      '-map','0:v:0','-map',meta.audio?'0:a:0':'1:a:0','-vf',`scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
      '-r','25','-c:v','libx264','-preset','fast','-pix_fmt','yuv420p','-c:a','aac','-ar','48000','-ac','2','-af','apad','-t',String(meta.seconds),`clip-${i}.mp4`],dir);
  }
  writeFileSync(join(dir,'clips.txt'),paths.map((_,i)=>`file 'clip-${i}.mp4'`).join('\n'));
  await runVideoEncoder(['-f','concat','-safe','1','-i','clips.txt','-c','copy','-movflags','+faststart','video.mp4'],dir);
  return {filePath:join(dir,'video.mp4'),durationSec};
}
