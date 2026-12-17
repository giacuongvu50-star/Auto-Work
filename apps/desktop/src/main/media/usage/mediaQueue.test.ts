import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaQueue, type MediaJobRequest } from './mediaQueue';
const dirs:string[]=[];
afterEach(()=>{for(const dir of dirs)rmSync(dir,{recursive:true,force:true});dirs.length=0;});
function fixture(execute: (job:any,page:any)=>Promise<any> =vi.fn(async(_j:any,p:any)=>({ok:true,filePath:`/${p.index}.png`,assetId:`a${p.index}`}))) {
 const dir=mkdtempSync(join(tmpdir(),'gravity-media-'));dirs.push(dir);
 const deps={file:join(dir,'jobs.json'),profile:()=> 'p',execute,changed:vi.fn()};
 return {queue:new MediaQueue(deps),deps,execute};
}
const request:MediaJobRequest={taskId:'t',variantId:'v',kind:'image',pages:[0,1,2].map(index=>({index,input:{prompt:`图${index}`}}))};
it('视频试片生成后暂停，重启恢复仍等认可，继续时不重做试片',async()=>{
 const {queue,deps,execute}=fixture();
 const job=queue.start('p',{...request,kind:'video',scope:'story',sampleIndex:0});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 expect(execute).toHaveBeenCalledTimes(1);
 const recovered=new MediaQueue(deps);
 expect(recovered.list('p')[0].billingRoundId).toBe(job.billingRoundId);
 expect(recovered.list('p')[0].sampleApproved).not.toBe(true);
 expect(recovered.list('p')[0].pages[1].state).toBe('queued');
 recovered.resume('p',job.id);
 await vi.waitFor(()=>expect(recovered.list('p')[0].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(3);
 expect(recovered.list('p')[0].sampleApproved).toBe(true);
});
it('视频重做独立计量，即使调用方沿用旧标识，恢复仍保留新版本标识',async()=>{
 const {queue,deps}=fixture();
 const original=queue.start('p',{...request,kind:'video',billingRoundId:'old-round'});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 const next=queue.start('p',{...request,kind:'video',billingRoundId:original.billingRoundId,baseJobId:original.id,pages:[{index:1,input:{prompt:'重新拍摄'}}]});
 await vi.waitFor(()=>expect(queue.list('p')[1].state).toBe('succeeded'));
 expect(next.billingRoundId).toBeTruthy();
 expect(next.billingRoundId).not.toBe(original.billingRoundId);
 expect(new MediaQueue(deps).list('p')[1].billingRoundId).toBe(next.billingRoundId);
});
it('失败的视频试片重试仍只生成试片，不偷偷继续其余镜头',async()=>{
 const execute=vi.fn().mockResolvedValueOnce({ok:false,error:'超时'}).mockResolvedValue({ok:true,assetId:'a',filePath:'/sample.mp4'});
 const {queue}=fixture(execute);const job=queue.start('p',{...request,kind:'video',sampleIndex:0});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 queue.resume('p',job.id);
 await vi.waitFor(()=>expect(execute).toHaveBeenCalledTimes(2));
 expect(queue.list('p')[0].state).toBe('paused');
 expect(queue.list('p')[0].sampleApproved).not.toBe(true);
});
it('试片的实际失败原因保留到队列摘要，重启后仍可看到',async()=>{
 const error='已达到本任务生成次数上限';
 const {queue,deps,execute}=fixture(vi.fn().mockResolvedValue({ok:false,error}));
 queue.start('p',{...request,kind:'video',sampleIndex:0});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 expect(queue.list('p')[0].message).toContain(error);
 expect(new MediaQueue(deps).list('p')[0].message).toContain(error);
 expect(execute).toHaveBeenCalledTimes(1);
});
it('密集进度合并写入，状态切换立即落盘',async()=>{
 vi.useFakeTimers();
 try {
  const {queue,deps}=fixture(()=>new Promise(()=>{}));const job=queue.start('p',request);
  deps.changed.mockClear();
  for(let i=0;i<100;i++)queue.progress('p',job.id,`进度${i}`);
  expect(deps.changed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(250);
  expect(deps.changed).toHaveBeenCalledTimes(1);
  expect(JSON.parse(readFileSync(deps.file,'utf8'))[0].message).toBe('进度99');
  queue.progress('p',job.id,'即将暂停');queue.pause('p',job.id);
  expect(JSON.parse(readFileSync(deps.file,'utf8'))[0].state).toBe('paused');
  expect(vi.getTimerCount()).toBe(0);
 } finally {vi.useRealTimers();}
});
it('同一请求重复提交只执行一批，逐页保存且不依赖页面',async()=>{
 let resolve!:(v:any)=>void;
 const {queue,execute}=fixture(vi.fn((_j,p)=>p.index===0?new Promise<any>(r=>resolve=r):Promise.resolve({ok:true,filePath:`/${p.index}.png`,assetId:`a${p.index}`})));
 const job=queue.start('p',request);
 expect(queue.start('p',request).id).toBe(job.id);
 resolve({ok:true,filePath:'/0.png',assetId:'a0'});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(3);
 expect(queue.list('other')).toEqual([]);
 expect(()=>queue.resume('other',job.id)).toThrow('不属于');
});
it('质量失败继续其他页，恢复只重做失败页',async()=>{
 const execute=vi.fn().mockResolvedValueOnce({ok:false,error:'质量失败',qualityRejected:true}).mockResolvedValue({ok:true,filePath:'/ok.png'});
 const {queue}=fixture(execute);const job=queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('partial'));
 queue.resume('p',job.id);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(4);
 expect(execute.mock.calls[3][1].index).toBe(0);
});
it('暂停等当前项完成，之后继续剩余项，不重复已成功页',async()=>{
 let resolve!:(v:any)=>void;const execute=vi.fn((_j,p)=>p.index===0?new Promise<any>(r=>resolve=r):Promise.resolve({ok:true,filePath:'/ok.png'}));
 const {queue}=fixture(execute);const job=queue.start('p',request);queue.pause('p',job.id);
 expect(queue.hasRunning()).toBe(true);
 expect(()=>queue.resume('p',job.id)).toThrow('仍在处理');
 resolve({ok:true,filePath:'/first.png'});
 await vi.waitFor(()=>expect(queue.hasRunning()).toBe(false));
 expect(execute).toHaveBeenCalledTimes(1);queue.resume('p',job.id);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(3);
});
it('重启不自动重发不明请求，入库记录可补回任务结果',async()=>{
 const {queue,deps}=fixture();const job=queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 const data=JSON.parse(readFileSync(deps.file,'utf8'));data[0].state='running';data[0].pages[2].state='running';delete data[0].pages[2].result;writeFileSync(deps.file,JSON.stringify(data));
 const execute=vi.fn();const recovered=new MediaQueue({...deps,execute});
 expect(recovered.list('p')[0].state).toBe('interrupted');expect(execute).not.toHaveBeenCalled();
 recovered.reconcile('p',[{id:'a2',taskId:'t',type:'image',filePath:'/2.png',tags:[`media-job:${job.id}`,'media-page:2']}]);
 expect(recovered.list('p')[0].state).toBe('succeeded');expect(execute).not.toHaveBeenCalled();
});
it('额度或网络失败暂停批次，未执行页保持队列状态',async()=>{
 const {queue,execute}=fixture(vi.fn(async()=>({ok:false,error:'额度不足'})));queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 expect(queue.list('p')[0].pages.map(p=>p.state)).toEqual(['failed','queued','queued']);expect(execute).toHaveBeenCalledTimes(1);
});
it('结束批次后只保存正在执行项，不再执行后续项或允许恢复',async()=>{
 let resolve!:(v:any)=>void;const execute=vi.fn(()=>new Promise<any>(r=>resolve=r));
 const {queue}=fixture(execute);const job=queue.start('p',request);queue.cancel('p',job.id);
 expect(queue.hasRunning()).toBe(true);resolve({ok:true,filePath:'/kept.png'});
 await vi.waitFor(()=>expect(queue.hasRunning()).toBe(false));
 expect(execute).toHaveBeenCalledTimes(1);expect(queue.list('p')[0].state).toBe('cancelled');
 expect(queue.list('p')[0].pages[0].result?.filePath).toBe('/kept.png');
 expect(()=>queue.resume('p',job.id)).toThrow('已结束');
});
it('暂停中的在途项也会在重启后标记为中断，禁止静默覆盖',async()=>{
 const {queue,deps}=fixture();queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 const data=queue.list('p');data[0].state='paused';data[0].pages[1].state='running';writeFileSync(deps.file,JSON.stringify(data));
 const recovered=new MediaQueue(deps);expect(recovered.list('p')[0].pages[1].state).toBe('interrupted');
 expect(()=>recovered.start('p',{...request,pages:[{index:0,input:{prompt:'修改后的画面'}}]})).toThrow('已有生成批次');
});
it('损坏记录保留原文件并阻止重新扣费，不阻止应用创建队列',()=>{
 const {deps}=fixture();writeFileSync(deps.file,'invalid-json');const log=vi.spyOn(console,'error').mockImplementation(()=>{});
 try{const recovered=new MediaQueue(deps);expect(()=>recovered.list('p')).toThrow('记录损坏');expect(()=>recovered.start('p',request)).toThrow('记录损坏');expect(readFileSync(deps.file,'utf8')).toBe('invalid-json');}finally{log.mockRestore();}
});
it('单页重做创建新版本，只生成选中页并保留旧版本与其他成果',async()=>{
 const execute=vi.fn(async(_j:any,p:any)=>({ok:true,filePath:`/${p.input.prompt}.png`,assetId:`asset-${p.input.prompt}`}));
 const {queue}=fixture(execute);const original=queue.start('p',{...request,scope:'illustration'});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 const fork=queue.start('p',{...request,scope:'illustration',baseJobId:original.id,pages:[{index:1,input:{prompt:'改图',modelId:'new'}}]});
 await vi.waitFor(()=>expect(queue.list('p')[1].state).toBe('succeeded'));
 expect(fork.id).not.toBe(original.id);expect(execute).toHaveBeenCalledTimes(4);
 const [old,next]=queue.list('p');expect(old.pages[1].result?.filePath).toBe('/图1.png');
 expect(next.pages.map(p=>p.result?.filePath)).toEqual(['/图0.png','/改图.png','/图2.png']);
 expect(next.pages[0].result?.assetId).toBe(old.pages[0].result?.assetId);
 expect(()=>queue.start('p',{...request,scope:'cover',baseJobId:original.id})).toThrow('不一致');
 expect(()=>queue.start('other',{...request,baseJobId:original.id})).toThrow('工作空间');
});
it('重做暂停批次的一页不会顺带执行未选页，旧批次保留',async()=>{
 const execute=vi.fn().mockResolvedValueOnce({ok:false,error:'网络中断'}).mockResolvedValue({ok:true,filePath:'/new.png'});
 const {queue}=fixture(execute);const original=queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 queue.start('p',{...request,baseJobId:original.id,pages:[{index:1,input:{prompt:'只处理第二张'}}]});
 await vi.waitFor(()=>expect(queue.list('p')[1].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(2);expect(queue.list('p')[0].state).toBe('cancelled');
 expect(queue.list('p')[0].pages[0].result?.error).toBe('网络中断');
 expect(queue.list('p')[1].pages.map(p=>p.state)).toEqual(['failed','succeeded','failed']);
});
it('任意页试样先执行，重启仍等待确认，继续不重复生成试样',async()=>{
 const {queue,deps,execute}=fixture();const job=queue.start('p',{...request,sampleIndex:2});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 expect(execute).toHaveBeenCalledTimes(1);expect(queue.list('p')[0].pages.map(p=>p.state)).toEqual(['queued','queued','succeeded']);
 const recovered=new MediaQueue(deps);expect(recovered.list('p')[0].sampleIndex).toBe(2);
 recovered.resume('p',job.id);
 await vi.waitFor(()=>expect(recovered.list('p')[0].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(3);expect(recovered.list('p')[0].sampleApproved).toBe(true);
});
it('试样质量失败也停止，重试成功后仍需要用户确认剩余项',async()=>{
 const execute=vi.fn().mockResolvedValueOnce({ok:false,error:'画面异常',qualityRejected:true}).mockResolvedValue({ok:true,filePath:'/sample.png'});
 const {queue}=fixture(execute);const job=queue.start('p',{...request,sampleIndex:1});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 expect(execute).toHaveBeenCalledTimes(1);queue.resume('p',job.id);
 await vi.waitFor(()=>expect(queue.list('p')[0].pages[1].state).toBe('succeeded'));
 expect(queue.list('p')[0].state).toBe('paused');expect(execute).toHaveBeenCalledTimes(2);
 expect(()=>queue.start('p',{...request,sampleIndex:8})).toThrow('试样页');
});

it('未填写其他页面也能试样，重启后禁止空白继续，补齐版本保留试样不重绘',async()=>{
 const {queue,deps,execute}=fixture();
 const job=queue.start('p',{...request,sampleIndex:1,pages:[{index:0,input:{prompt:''}},{index:1,input:{prompt:'试样画面'}},{index:2,input:{card:{heading:'',takeaway:'',points:['']}}}]});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 expect(execute).toHaveBeenCalledTimes(1);
 const recovered=new MediaQueue(deps);
 expect(()=>recovered.resume('p',job.id)).toThrow('第 1 张');
 expect(recovered.list('p')[0].sampleApproved).not.toBe(true);expect(execute).toHaveBeenCalledTimes(1);
 recovered.start('p',{...request,baseJobId:job.id,pages:[{index:0,input:{prompt:'补齐第一页'}},{index:2,input:{prompt:'补齐第三页'}}]});
 await vi.waitFor(()=>expect(recovered.list('p')[1].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(3);
 expect(recovered.list('p')[1].pages[1].result?.assetId).toBe(recovered.list('p')[0].pages[1].result?.assetId);
});
it('试样本页校验失败及普通批次空白页均在派发前拒绝',()=>{
 const {queue,execute}=fixture();
 expect(()=>queue.start('p',{...request,sampleIndex:0,pages:[{index:0,input:{prompt:''}}]})).toThrow('第 1 张');
 expect(()=>queue.start('p',{...request,pages:[{index:0,input:{prompt:'有描述'}},{index:1,input:{card:{heading:'',takeaway:'',points:['']}}}]})).toThrow('第 2 张');
 expect(queue.list('p')).toEqual([]);expect(execute).not.toHaveBeenCalled();
});
it('补齐试样剩余描述时继承后台参考图快照，无需重新提交临时引用',async()=>{
 const {queue,execute}=fixture();
 const job=queue.start('p',{...request,sampleIndex:0,pages:[{index:0,input:{prompt:'试样'}},{index:1,input:{prompt:'',referenceImageId:'temporary-reference',referenceSnapshot:'/saved/reference.data',modelId:'image-01'}}]});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 queue.start('p',{...request,baseJobId:job.id,pages:[{index:1,input:{prompt:'补齐描述'}}]});
 await vi.waitFor(()=>expect(queue.list('p')[1].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(2);
 expect(queue.list('p')[1].pages[1].input).toMatchObject({referenceSnapshot:'/saved/reference.data',referenceImageId:'temporary-reference',modelId:'image-01'});
});

it('退出会话中断当前和排队批次，不再派发后续页',async()=>{
 let release!:(v:any)=>void;
 const {queue,execute}=fixture(vi.fn(()=>new Promise<any>(r=>release=r)));
 queue.start('p',request);queue.start('p',{...request,taskId:'other'});
 queue.interrupt();release({ok:true,filePath:'/saved.png'});
 await vi.waitFor(()=>expect(queue.hasRunning()).toBe(false));
 expect(execute).toHaveBeenCalledTimes(1);
 expect(queue.list('p').every(j=>j.state==='interrupted')).toBe(true);
});

it('不同方案串行生成，描述和结果独立，同方案仍防止重复批次',async()=>{
 let release!:(v:any)=>void;
 const execute=vi.fn((job:any,page:any)=>job.variantId==='v'?new Promise<any>(r=>release=r):Promise.resolve({ok:true,filePath:`/${page.input.prompt}.png`}));
 const {queue}=fixture(execute);
 const first=queue.start('p',{...request,pages:[{index:0,input:{prompt:'方案一'}}]});
 const secondRequest={...request,variantId:'v2',pages:[{index:0,input:{prompt:'方案二'}}]};
 const second=queue.start('p',secondRequest);
 expect(second.state).toBe('queued');expect(execute).toHaveBeenCalledTimes(1);
 expect(queue.start('p',secondRequest).id).toBe(second.id);
 expect(()=>queue.start('p',{...secondRequest,pages:[{index:0,input:{prompt:'修改'}}]})).toThrow('当前方案已有');
 expect(()=>queue.start('p',{...secondRequest,baseJobId:first.id})).toThrow('不一致');
 release({ok:true,filePath:'/方案一.png'});
 await vi.waitFor(()=>expect(queue.list('p')[1].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledTimes(2);
 expect(queue.list('p').map(j=>j.pages[0].result?.filePath)).toEqual(['/方案一.png','/方案二.png']);
 expect(queue.list('p').map(j=>j.pages[0].input.prompt)).toEqual(['方案一','方案二']);
});
it('方案一暂停不阻塞方案二，恢复方案一等待方案二当前请求结束',async()=>{
 let release!:(v:any)=>void;
 const execute=vi.fn((job:any)=>job.variantId==='v2'?new Promise<any>(r=>release=r):Promise.resolve({ok:true,filePath:'/one.png'}));
 const {queue}=fixture(execute);
 const first=queue.start('p',{...request,sampleIndex:0});
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 queue.start('p',{...request,variantId:'v2',pages:[{index:0,input:{prompt:'第二套'}}]});
 queue.resume('p',first.id);
 expect(queue.list('p')[0].state).toBe('queued');expect(execute).toHaveBeenCalledTimes(2);
 release({ok:true,filePath:'/two.png'});
 await vi.waitFor(()=>expect(queue.list('p').every(j=>j.state==='succeeded')).toBe(true));
 expect(execute).toHaveBeenCalledTimes(4);
 expect(queue.list('p')[0].pages[0].result?.filePath).toBe('/one.png');
});
it('重启后的旧方案保持中断，新方案可以生成而不重发旧请求',async()=>{
 const {queue,deps}=fixture();queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 const data=queue.list('p');data[0].state='running';data[0].pages[2].state='running';writeFileSync(deps.file,JSON.stringify(data));
 const execute=vi.fn(async(_job:any)=>({ok:true,filePath:'/new.png'}));
 const recovered=new MediaQueue({...deps,execute});
 recovered.start('p',{...request,variantId:'v2',pages:[{index:0,input:{prompt:'新方案'}}]});
 await vi.waitFor(()=>expect(recovered.list('p')[1].state).toBe('succeeded'));
 expect(recovered.list('p')[0].state).toBe('interrupted');
 expect(execute).toHaveBeenCalledTimes(1);expect(execute.mock.calls[0][0].variantId).toBe('v2');
});
it('整组重做只使用当前张数与描述，保留旧批次结果',async()=>{
 const {queue,execute}=fixture();const first=queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 queue.start('p',{...request,baseJobId:first.id,replaceAll:true,pages:[{index:0,input:{prompt:'新首图'}},{index:1,input:{prompt:'新第二图'}}]});
 await vi.waitFor(()=>expect(queue.list('p')[1].state).toBe('succeeded'));
 expect(queue.list('p')[0].pages).toHaveLength(3);expect(queue.list('p')[1].pages).toHaveLength(2);
 expect(execute).toHaveBeenCalledTimes(5);
 expect(queue.list('p')[1].pages.map(p=>p.input.prompt)).toEqual(['新首图','新第二图']);
 expect(()=>queue.start('p',{...request,variantId:'other',baseJobId:first.id,replaceAll:true})).toThrow('不一致');
});
it('多选重做仅执行所选两页，未选页结果及原批次完整保留',async()=>{
 const execute=vi.fn(async(_job:any,page:any)=>({ok:true,filePath:`/${page.input.prompt}.png`}));
 const {queue}=fixture(execute);const original=queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 execute.mockClear();
 const fork=queue.start('p',{...request,baseJobId:original.id,pages:[{index:0,input:{prompt:'新第一页'}},{index:2,input:{prompt:'新第三页'}}]});
 await vi.waitFor(()=>expect(queue.list('p').find(j=>j.id===fork.id)?.state).toBe('succeeded'));
 expect(execute.mock.calls.map(call=>call[1].index)).toEqual([0,2]);
 const jobs=queue.list('p');expect(jobs.find(j=>j.id===fork.id)?.pages[1].result?.filePath).toBe('/图1.png');
 expect(jobs.find(j=>j.id===original.id)?.pages[0].result?.filePath).toBe('/图0.png');
});

it('部分重做失败后续作及重启只重试所选页，未选页不追加消耗',async()=>{
 const execute=vi.fn().mockResolvedValue({ok:false,error:'网络中断'});
 const {queue,deps}=fixture(execute);const original=queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('paused'));
 const fork=queue.start('p',{...request,baseJobId:original.id,pages:[{index:1,input:{prompt:'只重做第二张'}}]});
 await vi.waitFor(()=>expect(queue.list('p')[1].state).toBe('paused'));
 execute.mockClear();execute.mockResolvedValue({ok:true,filePath:String.raw`C:\Users\中文 用户\图片.png`});
 const restored=new MediaQueue(deps);restored.resume('p',fork.id);
 await vi.waitFor(()=>expect(restored.list('p')[1].state).toBe('succeeded'));
 expect(execute).toHaveBeenCalledOnce();expect(execute.mock.calls[0][1].index).toBe(1);
 expect(restored.list('p')[1].pages.filter(page=>page.excluded).map(page=>page.index)).toEqual([0,2]);
 const next=restored.start('p',{...request,baseJobId:fork.id,pages:[{index:2,input:{prompt:'再明确选择第三张'}}]});
 await vi.waitFor(()=>expect(restored.list('p').find(job=>job.id===next.id)?.state).toBe('succeeded'));
 expect(execute.mock.calls.map(call=>call[1].index)).toEqual([1,2]);
});
it('旧版未选页记录恢复后不会被继续生成',async()=>{
 const {queue,deps}=fixture();const original=queue.start('p',request);
 await vi.waitFor(()=>expect(queue.list('p')[0].state).toBe('succeeded'));
 const data=JSON.parse(readFileSync(deps.file,'utf8'));
 data[0].baseJobId='legacy';data[0].state='partial';data[0].pages[2].state='failed';data[0].pages[2].result={ok:false,error:'本轮未选择生成，可选中此页后重做。'};
 writeFileSync(deps.file,JSON.stringify(data));const execute=vi.fn();const restored=new MediaQueue({...deps,execute});
 expect(restored.list('p')[0].state).toBe('succeeded');restored.resume('p',original.id);expect(execute).not.toHaveBeenCalled();expect(restored.list('p')[0].state).toBe('succeeded');
});

it('平台任务编号立即持久化，应用中断后仍可查询同一个任务',async()=>{
 const {queue,deps}=fixture(()=>new Promise(()=>{}));const job=queue.start('p',{...request,kind:'video',sampleIndex:0});
 await vi.waitFor(()=>expect(queue.list('p')[0].pages[0].state).toBe('running'));
 queue.checkpoint('p',job.id,0,{videoProviderTaskId:'provider-123'});
 const saved=JSON.parse(readFileSync(deps.file,'utf8'));expect(saved[0].pages[0].input.videoProviderTaskId).toBe('provider-123');
 const restored=new MediaQueue(deps);expect(restored.list('p')[0].pages[0].input.videoProviderTaskId).toBe('provider-123');expect(restored.list('p')[0].state).toBe('interrupted');
});
