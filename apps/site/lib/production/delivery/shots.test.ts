import {beforeAll,beforeEach,afterAll,describe,it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {isPgAvailable} from '@/lib/db/__tests__/setup';
import {setupApiTests,teardownApiTests} from '@/app/api/v1/__tests__/helpers';
import {getPool} from '@/lib/db/client';
import {createMediaJob,approveTrial,repairFinalShot,ownedJob,acknowledgeDelivery} from '../jobs/jobs';
import {saveShot,ensureShot,shotBytes,shotExecutionPlan,continuitySpec,repairPlan} from './shots';
import {WAN_CREATE_PATH} from '../../../../../packages/core/src/providers/wan';
import {productionVideoUnit} from '../jobs/billing';
import {reserveMedia,markMedia} from '@/lib/ai/mediaUsage';
import {seal,unseal,jobToken} from '../config';
import {GET,PUT} from '@/app/api/internal/production/[id]/route';
import type {ProductionJob,ProductionPayload} from '../contracts';
const m=vi.hoisted(()=>({frames:vi.fn(),analyse:vi.fn()}));
vi.mock('@/lib/ai/executeVideoAnalysis',()=>({executeVideoAnalysis:m.analyse}));
vi.mock('./media',()=>({continuityFrames:m.frames,analysisMediaFile:vi.fn(async()=>({data:"test-video"})),renderLocalCard:vi.fn(async()=>Buffer.from('four-second-card'))}));
vi.mock('@/lib/billing/entitlements',()=>({loadUserEntitlements:async()=>({planId:'pro',entitlements:{videoDailyQuota:30}})}));
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSP8AAAAASUVORK5CYII=';
const payload:ProductionPayload={creativePacket:{intent:'复刻参考动作',scriptVersion:'v1',requiresAudio:true,script:{shots:[0,1,2].map(i=>({id:'s'+i,start:i*4,end:(i+1)*4,transition:{kind:i?'continuous':'cut'}}))}},shots:[0,1,2].map(()=>({path:'/v2/video_generation',body:{model:'MiniMax-H3',duration:4,resolution:'768P',ratio:'9:16',content:[{type:'text',text:'Keep the approved motion'}]}}))};
describe.skipIf(!isPgAvailable())('immutable shot checkpoints and explicit repair, PostgreSQL',()=>{
 let root:string;
 beforeAll(async()=>{await setupApiTests();root=await mkdtemp(path.join(os.tmpdir(),'gravity-shot-test-'));process.env.GRAVITY_PRODUCTION_STORAGE=root;});
 afterAll(async()=>{await teardownApiTests();await rm(root,{recursive:true,force:true});});
 beforeEach(async()=>{
  vi.clearAllMocks();process.env.GRAVITY_AI_CONFIG_KEY='a'.repeat(64);process.env.GRAVITY_COMFY_BROKER_SECRET='b'.repeat(64);process.env.GRAVITY_COMFY_URL='http://127.0.0.1:8188';
  m.frames.mockResolvedValue({first:png,last:png,duration:4,hasAudio:true,width:160,height:90});
  await getPool().query('DELETE FROM public.production_jobs');await getPool().query('DELETE FROM public.ai_media_requests');await getPool().query('DELETE FROM public.video_usage_units');
  await getPool().query("INSERT INTO public.users(id,email,password_hash) VALUES('shots-user','shots@example.test','unused') ON CONFLICT DO NOTHING");
 });
 const trial=()=>createMediaJob({userId:'shots-user',profileId:'profile',taskId:'task',requestKey:randomUUID(),kind:'trial',payload});
 async function ready(job:ProductionJob){
  await getPool().query("UPDATE public.production_jobs SET status='succeeded',delivered_at=now(),result=$2 WHERE id=$1",[job.id,JSON.stringify({artifact:{filename:job.id+'.mp4',sha256:'a'.repeat(64),bytes:12,mime:'video/mp4'},taskIds:['old-0','old-1','old-2']})]);
  return (await ownedJob('shots-user',job.id))!;
 }
 async function final(){const t=await trial();await saveShot(t,0,Buffer.from('original-0'),['old-0']);await ready(t);const f=await approveTrial('shots-user',t.id,t.payload_hash);for(let i=0;i<3;i++)await saveShot(f,i,Buffer.from('original-'+i),['old-'+i]);return ready(f);}
 it('文字卡本地交付，保存独立文件且不创建模型任务号',async()=>{
  const withCard=structuredClone(payload);
  const script=withCard.creativePacket.script as {shots:any[]};
  script.shots[1].screenCard={start:4,end:8,text:'妈妈的愿望'};
  withCard.creativePacket.h3Plan=[{source:'h3'},{source:'local-card',roomTone:true},{source:'h3'}];
  const t=await createMediaJob({userId:'shots-user',profileId:'profile',taskId:'task',requestKey:randomUUID(),kind:'trial',payload:withCard});
  await saveShot(t,0,Buffer.from('opening'),['opening-task']);await ready(t);
  const f=await approveTrial('shots-user',t.id,t.payload_hash);
  expect((await shotExecutionPlan(f,withCard)).generateIndices).toEqual([2]);
  expect((await ensureShot(f,1)).taskIds).toEqual([]);
  expect(await shotBytes(f,1)).toEqual(Buffer.from('four-second-card'));
 });
 it('插卡后回接指定现场末帧；切点证据不足时暂停接镜',async()=>{
  const source=await final();
  const script=(payload.creativePacket.script as {shots:any[]});
  const revised=structuredClone(payload);
  const shots=(revised.creativePacket.script as typeof script).shots;
  shots[2].transition={kind:'cut',referenceShotId:shots[0].id};
  shots[0].cutAcceptance=['手机在手中'];
  m.analyse.mockResolvedValueOnce(Response.json({result:JSON.stringify({items:[{verdict:'uncertain',evidence:'看不到手'}]})}));
  await expect(continuitySpec(source,2,payload.shots[2],revised)).rejects.toThrow('CUT_ACCEPTANCE_NOT_CONFIRMED');
  m.analyse.mockResolvedValueOnce(Response.json({result:JSON.stringify({items:[{verdict:'pass',evidence:'末帧可见右手握手机'}]})}));
  m.frames.mockClear();
  await continuitySpec(source,2,payload.shots[2],revised);
  expect(m.frames.mock.calls.map(call=>call[0])).toEqual([expect.stringContaining('-shot-0.mp4'),expect.stringContaining('-shot-0.mp4')]);
 });
 it.each(['different','uncertain'])('blocks action %s even with explicit acknowledgement',async verdict=>{
  const t=await ready(await trial());
  await getPool().query("UPDATE public.production_jobs SET review_status=$2,review_encrypted=$3 WHERE id=$1",[t.id,verdict,seal('review:'+t.id,{version:t.payload_hash,artifactHash:'a'.repeat(64),report:{items:[{aspect:'action',verdict}]}})]);
  await expect(approveTrial('shots-user',t.id,t.payload_hash,true)).rejects.toThrow('TRIAL_ACTION_NOT_ACCEPTABLE');
  expect((await getPool().query('SELECT 1 FROM public.production_jobs WHERE parent_id=$1',[t.id])).rowCount).toBe(0);
 });
 it('validates media, rejects replacement bytes and detects disk tampering',async()=>{
  const t=await trial();m.frames.mockResolvedValueOnce({first:png,last:png,duration:7,hasAudio:true});
  await expect(saveShot(t,0,Buffer.from('wrong-duration'),['id'])).rejects.toThrow('SHOT_MEDIA_MISMATCH');
  await saveShot(t,0,Buffer.from('original'),['id']);
  await expect(saveShot(t,0,Buffer.from('changed'),['id'])).rejects.toThrow('SHOT_CHECKPOINT_IMMUTABLE');
  await writeFile(path.join(root,t.id+'-shot-0.mp4'),'tampered');
  await expect(shotBytes(t,0)).rejects.toThrow('SHOT_ARTIFACT_CHANGED');
 });
 it('creates one replacement, preserves other shot bytes and snapshots real visual references',async()=>{
  const source=await final(),key=randomUUID();
  const revisions=await Promise.all([repairFinalShot('shots-user',source.id,source.payload_hash,1,'保持身份，修正方向',key),repairFinalShot('shots-user',source.id,source.payload_hash,1,'保持身份，修正方向',key)]);
  const child=revisions[0];expect(child.id).toBe(revisions[1].id);
  expect(await shotExecutionPlan(child,payload)).toMatchObject({indices:[0,1,2],generateIndices:[1]});
  expect(await shotBytes(child,0)).toEqual(Buffer.from('original-0'));expect(await shotBytes(child,2)).toEqual(Buffer.from('original-2'));
  await expect(ensureShot(child,1)).rejects.toThrow('SHOT_NOT_AVAILABLE');
  const spec=await continuitySpec(child,1,payload.shots[1],payload);
  expect((spec.body.content as any[]).filter(c=>c.type==='image_url')).toHaveLength(3);
  expect(JSON.stringify(spec)).toContain('保持身份，修正方向');
  m.frames.mockRejectedValue(Error('must reuse frozen inputs'));expect(await continuitySpec(child,1,payload.shots[1],payload)).toEqual(spec);
  m.frames.mockResolvedValue({first:png,last:png,duration:4,hasAudio:true});
  await saveShot(child,1,Buffer.from('repaired-1'),['new-1']);
  expect(await shotBytes(source,1)).toEqual(Buffer.from('original-1'));expect(await shotBytes(child,1)).toEqual(Buffer.from('repaired-1'));
  expect(unseal(child.id,child.payload_encrypted)).toEqual(payload);expect(await repairPlan(child)).toMatchObject({sourceId:source.id,index:1});
  const unit=await productionVideoUnit(child);expect(unit.key).toBe(`comfy:${child.id}:final`);
  const request=await reserveMedia('shots-user','video','/v2/video_generation','https://api.minimax.io',unit,`comfy-${child.id}-1`);await markMedia(request,'submitted','new-1');await markMedia(request,'ready');
  await ready(child);await acknowledgeDelivery('shots-user',child.id,'a'.repeat(64));
  expect((await getPool().query('SELECT completed_at FROM public.video_usage_units WHERE unit_key=$1',[unit.key])).rows[0].completed_at).toBeTruthy();
  await expect(repairFinalShot('other',source.id,source.payload_hash,1,'change',randomUUID())).rejects.toThrow('SHOT_REPAIR_SOURCE_INVALID');
  await expect(repairFinalShot('shots-user',source.id,source.payload_hash,2,'change',randomUUID())).rejects.toThrow('SHOT_REPAIR_NEWER_VERSION');
 });
 it('Wan 中间镜修复使用前尾与后首两张实际帧，并冻结输入避免重复取材',async()=>{
  const wp={...payload,shots:payload.shots.map(()=>({path:WAN_CREATE_PATH,body:{model:'wan3.0-video',input:{prompt:'复刻已确认动作'},parameters:{duration:4,resolution:'720P',ratio:'9:16',audio:true}}}))};
  const t=await createMediaJob({userId:'shots-user',profileId:'profile',taskId:'wan-task',requestKey:randomUUID(),kind:'trial',payload:wp});
  await saveShot(t,0,Buffer.from('wan-trial'),['wan-0']);await ready(t);
  const f=await approveTrial('shots-user',t.id,t.payload_hash);
  for(let i=0;i<3;i++)await saveShot(f,i,Buffer.from('wan-'+i),['wan-'+i]);
  const source=await ready(f),child=await repairFinalShot('shots-user',source.id,source.payload_hash,1,'只修复门槛方向',randomUUID());
  const spec=await continuitySpec(child,1,wp.shots[1],wp),body=spec.body as any;
  expect(body.input.media.map((m:any)=>m.type)).toEqual(['first_frame','last_frame']);
  expect(body.input.prompt).toContain('前一镜实际结束状态');expect(body.input.prompt).toContain('后续保留镜头的开始状态');
  expect(body.input.prompt).toContain('只修复门槛方向');
  m.frames.mockRejectedValue(Error('cannot extract twice'));
  expect(await continuitySpec(child,1,wp.shots[1],wp)).toEqual(spec);
 });
 it('H3 切机位承接动作用上镜尾帧，普通切镜只取人物参考',async()=>{
  const job=await final();
  const script={shots:[{transition:{kind:'cut'}},{transition:{kind:'cut',matchAction:true}},{transition:{kind:'cut'}}]};
  const plan={...payload,creativePacket:{...payload.creativePacket,script}};
  const matched=await continuitySpec(job,1,plan.shots[1],plan);
  const jump=await continuitySpec(job,2,plan.shots[2],plan);
  const entries=matched.body.content as {type:string;text?:string}[];
  expect(entries.filter(e=>e.type==='image_url')).toHaveLength(2);
  expect(entries[0].text).toContain('new approved camera angle');
  expect((jump.body.content as {type:string}[]).filter(e=>e.type==='image_url')).toHaveLength(1);
 });
 it('copies reused checkpoints so the new result does not depend on parent files',async()=>{
  const source=await final(),child=await repairFinalShot('shots-user',source.id,source.payload_hash,1,'修正',randomUUID());
  await ensureShot(child,0);await rm(path.join(root,source.id+'-shot-0.mp4'));
  expect(await shotBytes(child,0)).toEqual(Buffer.from('original-0'));
 });
 it('rejects an old executor before giving it the new plan, and checkpoint upload cannot submit paid work',async()=>{
  const t=await trial();await getPool().query("UPDATE public.production_jobs SET status='running' WHERE id=$1",[t.id]);
  const url='http://localhost/api/internal/production/'+t.id,ctx={params:Promise.resolve({id:t.id})};
  const headers={authorization:'Bearer '+jobToken(t.id)};
  expect((await GET(new Request(url,{headers}),ctx)).status).toBe(409);
  const plan=await GET(new Request(url,{headers:{...headers,'X-Gravity-Shot-Protocol':'1'}}),ctx);
  expect(await plan.json()).toMatchObject({checkpointProtocol:1,reuseIndices:[],shotIndices:[0]});
  expect((await PUT(new Request(url+'?shot=0',{method:'PUT',headers,body:'bytes'}),ctx)).status).toBe(409);
  expect((await getPool().query("SELECT 1 FROM public.production_operations WHERE job_id=$1 AND operation='submit:0'",[t.id])).rowCount).toBe(0);
  expect((await PUT(new Request(url,{method:'PUT',headers,body:'bytes'}),ctx)).status).toBe(400);
 });
});
