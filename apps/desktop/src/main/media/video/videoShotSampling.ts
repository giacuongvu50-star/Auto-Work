import { spawn } from 'node:child_process';
import { videoEncoderPath } from './videoEncoderPath';

export const REFERENCE_ANALYSIS_VERSION = 'shot-evidence-v2';
export interface VideoSampleRange { start: number; end: number }

/** 画面突变只是候选；不把检测结果冒充剪辑或连续运镜的语义理解。 */
export function shotSampleTimes(range: VideoSampleRange, cuts: number[]): number[] {
  const { start, end } = range;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw Error('参考时间范围无效');
  const boundaries = [start, ...[...new Set(cuts)].filter(t => Number.isFinite(t) && t > start && t < end).sort((a,b)=>a-b), end];
  const times = new Set<number>();
  const add = (t:number) => times.add(Math.floor(Math.min(end-.001, Math.max(start,t))*1000)/1000);
  for (let i=0;i<boundaries.length-1;i++) {
    const a=boundaries[i], b=boundaries[i+1], inset=Math.min(.04,(b-a)/4);
    add(a); add((a+b)/2); add(b-inset);
    // 开场和长镜头仍保留检查点，降低漏检渐变/动作变化的影响。
    for(let t=a+2;t<b-.04;t+=2)add(t);
  }
  for(const offset of [.25,.5,1,2,3])if(start+offset<end)add(start+offset);
  if(times.size>36)throw Error('参考镜头或变化较多，请选择更短片段后读取，避免遗漏关键画面');
  return [...times].sort((a,b)=>a-b);
}

export function detectVideoCuts(path:string, range:VideoSampleRange):Promise<number[]> {
  return new Promise((resolve,reject)=>{
    const child=spawn(videoEncoderPath(),['-hide_banner','-loglevel','info','-ss',String(range.start),'-i',path,'-t',String(range.end-range.start),'-an','-vf',"scale=160:-2,select='gt(scene,0.25)',showinfo",'-f','null','-'],{windowsHide:true});
    let output='',overflow=false,timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;child.kill();},60000);
    child.stdout.resume();
    child.stderr.on('data',chunk=>{output+=String(chunk);if(output.length>2*1024*1024){overflow=true;child.kill();}});
    child.once('error',()=>{clearTimeout(timer);reject(Error('镜头检测无法启动，请检查视频编码器'));});
    child.once('close',code=>{
      clearTimeout(timer);
      if(code!==0||overflow||timedOut){reject(Error('镜头检测未完成，请缩短参考片段后重试'));return;}
      resolve([...output.matchAll(/\bpts_time:([\d.eE+-]+)/g)].map(m=>range.start+Number(m[1])).filter(Number.isFinite));
    });
  });
}
