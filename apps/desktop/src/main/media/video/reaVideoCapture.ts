import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync, writeFileSync } from 'node:fs';
import { join, win32 } from 'node:path';

export const REA_VERSION = '6.5.0';
export const REA_OUTPUT_LIMIT = 64 * 1024 * 1024;
export interface ReaVideoEvidence {
  engine: 'rea'; version: string; evidenceId: string; sourceSha256: string;
  recordPath: string; limitations: string[];
  analysisVersion?: string;
  sampling?: { method: 'scene-change'; candidates: number[]; start: number; end: number };
}
export function findReaBrowser(platform=process.platform, env=process.env, exists=existsSync):string {
  const windowsEnv=Object.fromEntries(Object.entries(env).map(([key,value])=>[key.toUpperCase(),value]));
  const candidates=platform==='darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ] : platform==='win32' ? [windowsEnv.PROGRAMW6432,windowsEnv.PROGRAMFILES,windowsEnv['PROGRAMFILES(X86)'],windowsEnv.LOCALAPPDATA].filter((p):p is string=>!!p)
    .flatMap(root=>[win32.join(root,'Google','Chrome','Application','chrome.exe'),win32.join(root,'Microsoft','Edge','Application','msedge.exe')])
    : ['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser','/opt/google/chrome/chrome'];
  const path=candidates.find(exists);
  if(!path)throw Error('REA 已内置，但未找到 Chrome 或 Edge。请安装其中一个浏览器后重新读取参考；无需登录浏览器。');
  return path;
}
export function reaVideoTimes(duration:number, range?:{start:number;end:number}):number[] {
  if(!Number.isFinite(duration)||duration<=0||duration>300)throw Error('请选择不超过5分钟的参考视频');
  if(range) {
    if(!Number.isFinite(range.start)||!Number.isFinite(range.end)||range.start<0||range.end>duration+.05||range.end-range.start<2||range.end-range.start>6.01)throw Error('参考片段超出视频范围，请重新选择');
    return Array.from({length:12},(_,i)=>Math.round((range.start+(range.end-range.start)*i/12)*1000)/1000);
  }
  return [...new Set([0,.08,.2,.35,.5,.65,.8,.95].map(f=>Math.round(duration*f*1000)/1000))];
}

/** 仅提供这次已校验的视频，不暴露素材目录或用户浏览器登录态。 */
export async function serveReaVideo(path:string,times:number[]) {
  const token=randomUUID(),base='/'+token,size=statSync(path).size;
  if(!size||size>200*1024*1024)throw Error('参考视频必须为不超过200MB的文件');
  const nonce=randomUUID();
  const html=`<!doctype html><html><meta charset="utf-8"><style>html,body{margin:0;background:#10141b;color:#fff;font:14px sans-serif}canvas{width:960px;height:540px;display:block}video{display:none}footer{height:60px;display:flex;align-items:center;gap:8px;padding:0 12px}button{padding:6px}</style><canvas id="frame" width="960" height="540"></canvas><video id="video" preload="auto" muted src="${base}/video"></video><footer><span id="status">正在解码</span>${times.map((t,i)=>`<button id="sample-${i}" disabled>${t.toFixed(2)}s</button>`).join('')}</footer><script nonce="${nonce}">
const times=${JSON.stringify(times)},v=document.querySelector('video'),canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d'),status=document.querySelector('#status');
const draw=(i,actual)=>{ctx.fillStyle='#10141b';ctx.fillRect(0,0,960,540);const scale=Math.min(960/v.videoWidth,540/v.videoHeight),w=v.videoWidth*scale,h=v.videoHeight*scale;ctx.drawImage(v,(960-w)/2,(540-h)/2,w,h);canvas.dataset.frame=String(i);canvas.dataset.time=String(actual);status.textContent='采样 '+actual.toFixed(3)+' 秒';};
v.addEventListener('loadeddata',()=>{document.querySelectorAll('button').forEach((b,i)=>{b.disabled=false;b.onclick=()=>{delete canvas.dataset.frame;const finish=()=>{draw(i,v.currentTime);};if(Math.abs(v.currentTime-times[i])<.0005)finish();else{v.addEventListener('seeked',finish,{once:true});v.currentTime=times[i];}};});},{once:true});
v.addEventListener('error',()=>{status.textContent='视频解码失败';});
</script></html>`;
  const server=createServer((req,res)=>{
    const host=req.headers.host;
    if(host!==`127.0.0.1:${(server.address() as {port:number})?.port}`||req.headers.origin&&req.headers.origin!==`http://${host}`||!['GET','HEAD'].includes(req.method??'')) {res.writeHead(403);res.end();return;}
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',`default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-ancestors 'none'`);
    if(req.url===base){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(req.method==='HEAD'?'':html);return;}
    if(req.url!==base+'/video'){res.writeHead(404);res.end();return;}
    let start=0,end=size-1;
    if(req.headers.range){const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);if(!match){res.writeHead(416);res.end();return;}start=Number(match[1]);end=match[2]?Number(match[2]):end;if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||end>=size){res.writeHead(416);res.end();return;}}
    res.setHeader('Content-Type',path.toLowerCase().endsWith('.webm')?'video/webm':'video/mp4');res.setHeader('Accept-Ranges','bytes');res.setHeader('Content-Length',end-start+1);
    if(req.headers.range){res.statusCode=206;res.setHeader('Content-Range',`bytes ${start}-${end}/${size}`);}
    if(req.method==='HEAD'){res.end();return;}
    const stream=createReadStream(path,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve());});
  return {url:`http://127.0.0.1:${(server.address() as {port:number}).port}${base}`,close:()=>{server.closeAllConnections();server.close();}};
}
export function reaVideoScenario(url:string,browser:string,times:number[]) {
  return {browser:{mode:'launch',executable_path:browser,headless:true},start_url:{url},environment:{viewport:{width:960,height:600},service_workers:'block'},actions:times.flatMap((_,i)=>[
    {step_id:`seek-${i}`,action:'click',locator:{kind:'css',selector:`#sample-${i}`},timeout_ms:15000},
    {step_id:`frame-${i}`,action:'wait_for',locator:{kind:'css',selector:`canvas[data-frame="${i}"]`},state:'attached',timeout_ms:15000},
  ]),capture:{after_each_step:['screenshot','dom'],at_end:['url']}};
}
export function saveReaFrames(raw:string,times:number[],dir:string,sourceSha256:string) {
  if(Buffer.byteLength(raw)>REA_OUTPUT_LIMIT)throw Error('REA 返回内容超出本次读取上限');
  let evidence:any;try{evidence=JSON.parse(raw);}catch{throw Error('REA 未返回有效的分析记录，请重试');}
  const capture=evidence.normalized_result;
  if(evidence.operation!=='capture_browser_scenario'||typeof evidence.evidence_id!=='string'||!Array.isArray(capture?.steps))throw Error('REA 未完成视频读取，请检查浏览器后重试');
  const frames=times.map((requestedTime,i)=>{
    const step=capture.steps.find((s:any)=>s.step_id===`frame-${i}`);
    const artifact=step?.artifacts?.screenshot;
    const dom=step?.artifacts?.dom;
    if(step?.status!=='completed'||artifact?.state!=='captured'||dom?.state!=='captured')throw Error(`REA 未能读取第 ${i+1} 个画面，不会使用不完整的参考生成`);
    const png=artifact.value,bytes=Buffer.from(png.data_base64??'','base64');
    if(png.media_type!=='image/png'||bytes.length!==png.bytes||bytes.length>5*1024*1024||createHash('sha256').update(bytes).digest('hex')!==png.sha256||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('REA 画面校验失败');
    const tag=String(dom.value?.text??'').match(/<canvas\b[^>]*\bdata-frame=["']\d+["'][^>]*>/i)?.[0];
    const actual=tag?.match(/data-time=["']([\d.]+)["']/)?.[1];
    if(!tag?.includes(`data-frame="${i}"`)||actual===undefined||!Number.isFinite(Number(actual))||Math.abs(Number(actual)-requestedTime)>.15)throw Error('REA 画面时间与采样位置不一致');
    const path=join(dir,`rea-frame-${i}.png`);writeFileSync(path,bytes,{mode:0o600});return {time:Number(actual),path};
  });
  const recordPath=join(dir,'rea-evidence.json');writeFileSync(recordPath,raw,{mode:0o600});
  const result:ReaVideoEvidence={engine:'rea',version:REA_VERSION,evidenceId:evidence.evidence_id,sourceSha256,recordPath,
    limitations:['仅观察列出的时间点；未分析完整音轨、对白或连续运镜。',...(Array.isArray(evidence.limitations)?evidence.limitations.filter((s:unknown)=>typeof s==='string').slice(0,10):[])]};
  return {frames,evidence:result};
}
