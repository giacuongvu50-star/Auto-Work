import { utilityProcess, app } from 'electron';
import { StringDecoder } from 'node:string_decoder';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { creativeImageData, renderCreativeHtml, videoDuration } from '../reference/referenceCreativeRender';
import { findReaBrowser, REA_OUTPUT_LIMIT, reaVideoScenario, reaVideoTimes, saveReaFrames, serveReaVideo } from './reaVideoCapture';
import { detectVideoCuts, shotSampleTimes, REFERENCE_ANALYSIS_VERSION } from './videoShotSampling';

// 子进程只继承运行浏览器需要的系统环境，不继承模型密钥或 Node 注入参数。
export function reaEnvironment(source: NodeJS.ProcessEnv = process.env) {
  return Object.fromEntries(Object.entries(source).filter(([key,value]) => value !== undefined && /^(PATH|HOME|USERPROFILE|SYSTEMROOT|SYSTEMDRIVE|APPDATA|WINDIR|TEMP|TMP|TMPDIR|LOCALAPPDATA|PROGRAMW6432|PROGRAMFILES|PROGRAMFILES\(X86\)|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|LANG)$/i.test(key))) as Record<string,string>;
}
export function runReaCapture(requestPath:string, dir:string):Promise<string> {
  const cli=join(__dirname,'rea-video-worker.cjs');
  return new Promise((resolve,reject)=>{
    const child=utilityProcess.fork(cli,['capture-browser-scenario',requestPath,'--format','json'],{cwd:dir,env:reaEnvironment(),stdio:'pipe',serviceName:'Gravity 参考画面读取'});
    let size=0,output='',diagnostic='',stopped=false;
    const decoder=new StringDecoder('utf8');
    const stop=()=>child.kill();
    const timer=setTimeout(()=>fail('REA 读取超过3分钟，请缩短参考视频后重试'),180000);
    const cleanup=()=>{clearTimeout(timer);app.off('before-quit',stop);};
    const fail=(message:string)=>{if(stopped)return;stopped=true;cleanup();child.kill();if(diagnostic)writeFileSync(join(dir,'rea-error.log'),diagnostic,{mode:0o600});reject(Error(message));};
    app.once('before-quit',stop);
    child.stdout?.on('data',(data:Buffer)=>{size+=data.length;if(size>REA_OUTPUT_LIMIT)fail('REA 读取结果过大，请缩短视频');else output+=decoder.write(data);});
    // 不把可能含本地路径的第三方日志回显到界面。
    child.stderr?.on('data',(data:Buffer)=>{diagnostic=(diagnostic+data.toString()).slice(-8000);});
    child.on('error',()=>fail('REA 读取进程异常退出，请重试'));
    child.on('exit',(code:number)=>{cleanup();if(stopped)return;stopped=true;if(code!==0&&diagnostic)writeFileSync(join(dir,'rea-error.log'),diagnostic,{mode:0o600});code===0?resolve(output+decoder.end()):reject(Error(`REA 读取失败（退出码 ${code}），请检查 Chrome 或 Edge 后重试`));});
  });
}
let capturing=false;
export async function sampleReaVideo(path:string, dir:string, hash:string, progress:(message:string)=>void=()=>{}, range?:{start:number;end:number}) {
  if(capturing)throw Error('正在读取另一条参考视频，请稍候再试');
  capturing=true;
  let server:Awaited<ReturnType<typeof serveReaVideo>>|undefined;
  try {
    progress('正在检查参考视频与本地浏览器');
    const browser=findReaBrowser(),duration=await videoDuration(path);
    reaVideoTimes(duration,range); // 沿用文件时长和用户选段边界校验。
    const selected=range??{start:0,end:duration};
    progress('正在检测镜头变化，并保留开场和每段的起始、中间、结束画面');
    const cuts=await detectVideoCuts(path,selected),times=shotSampleTimes(selected,cuts);
    server=await serveReaVideo(path,times);
    const request=join(dir,'rea-request.json');
    writeFileSync(request,JSON.stringify(reaVideoScenario(server.url,browser,times)),{mode:0o600});
    progress('正在逐段读取参考画面，保存时间点与观察依据');
    const result=saveReaFrames(await runReaCapture(request,dir),times,dir,hash);
    result.evidence.analysisVersion=REFERENCE_ANALYSIS_VERSION;
    result.evidence.sampling={method:'scene-change',candidates:cuts,...selected};
    result.evidence.limitations.push('画面突变仅为镜头候选；渐变可能漏检，快速运动可能误检。');
    writeFileSync(join(dir,'sampling.json'),JSON.stringify({times,evidence:result.evidence}),{mode:0o600});
    server.close();server=undefined;
    const sections=result.frames.map(f=>`<section><img src="${creativeImageData(f.path)}"><p>${f.time.toFixed(3)} 秒</p></section>`).join('');
    const sheet=await renderCreativeHtml(`<html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{margin:0;display:grid;grid-template-columns:repeat(4,400px);background:#fff;font:20px sans-serif}section{height:280px}img{width:400px;height:250px;object-fit:contain}p{margin:2px}</style>${sections}</html>`,dir,'rea-sheet',1600,280*Math.ceil(result.frames.length/4));
    return {...result,data:creativeImageData(sheet)};
  } finally {server?.close();capturing=false;}
}
