import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import * as analysis from '@/lib/ai/executeVideoAnalysis';
import { mediaRuntime } from '../delivery/mediaRuntime';
import { saveShot } from '../delivery/shots';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isPgAvailable } from '@/lib/db/__tests__/setup';
import { setupApiTests, teardownApiTests } from '@/app/api/v1/__tests__/helpers';
import { getPool } from '@/lib/db/client';
import { createMediaJob, approveTrial, acknowledgeDelivery, ownedJob, createDiagnostic } from './jobs';
import { workerTick } from './worker';
import { resumeJob } from './recovery';
import { seal, unseal, authorizedNode, jobToken, digest } from '../config';
import { parsePayload, safeJob, type ProductionPayload } from '../contracts';
import {productionVideoUnit} from './billing';
import {reserveMedia,markMedia} from '@/lib/ai/mediaUsage';
import {videoUsage} from '@/lib/ai/videoUsage';
const mock = vi.hoisted(() => ({ submit: vi.fn(), inspect: vi.fn(), request: vi.fn() }));
vi.mock('../providers/client', () => ({ submit: mock.submit, inspect: mock.inspect, comfyRequest: mock.request }));
vi.mock('@/lib/billing/entitlements', () => ({ loadUserEntitlements: async () => ({ planId:'pro',entitlements:{videoDailyQuota:30} }) }));
const payload: ProductionPayload = { creativePacket:{intent:'Mixed POV following reference shots',scriptVersion:'script-v1'}, shots:[{path:'/v1/video_generation',body:{model:'MiniMax-Hailuo-2.3',prompt:'Private script',duration:6,resolution:'768P'}}] };

describe('production trust boundaries', () => {
  beforeEach(() => { process.env.GRAVITY_AI_CONFIG_KEY='a'.repeat(64); process.env.GRAVITY_COMFY_BROKER_SECRET='b'.repeat(64); });
  it('binds private payload ciphertext and node authorization to the exact job', () => {
    const id=randomUUID(),other=randomUUID(), encrypted=seal(id,payload);
    expect(encrypted).not.toContain('Private script'); expect(unseal(id,encrypted)).toEqual(payload);
    expect(() => unseal(other,encrypted)).toThrow();
    expect(authorizedNode(new Request('http://local',{headers:{authorization:'Bearer '+jobToken(id)}}),id)).toBe(true);
    expect(authorizedNode(new Request('http://local',{headers:{authorization:'Bearer '+jobToken(id)}}),other)).toBe(false);
  });
  it('requires actual intent and a script version, and rejects mixed media types', () => {
    expect(parsePayload('trial',payload).creativePacket.intent).toContain('Mixed POV');
    expect(() => parsePayload('trial',{...payload,creativePacket:{}})).toThrow();
    expect(() => parsePayload('image',payload)).toThrow();
  });
  it('never serializes prompts, user identity or ciphertext to public job state', () => {
    const result=safeJob({id:randomUUID(),kind:'trial',status:'running',payload_hash:'hash',workflow_version:'v1',user_id:'secret-user',payload_encrypted:'secret-payload'} as any);
    expect(JSON.stringify(result)).not.toContain('secret'); expect(result.artifact).toBeNull();
  });
});

describe.skipIf(!isPgAvailable())('durable production queue, real PostgreSQL', () => {
  let root:string;
  beforeAll(async()=>{ await setupApiTests(); root=await mkdtemp(path.join(os.tmpdir(),'gravity-comfy-test-')); process.env.GRAVITY_PRODUCTION_STORAGE=root; });
  afterAll(async()=>{ await teardownApiTests(); if(root)await rm(root,{recursive:true,force:true}); });
  beforeEach(async()=>{
    vi.clearAllMocks(); process.env.GRAVITY_AI_CONFIG_KEY='a'.repeat(64); process.env.GRAVITY_COMFY_URL='http://127.0.0.1:8188';
    await getPool().query('DELETE FROM public.production_jobs'); await getPool().query('DELETE FROM public.ai_media_requests'); await getPool().query('DELETE FROM public.video_usage_units');
    await getPool().query("INSERT INTO public.users(id,email,password_hash) VALUES('workflow-user','workflow@example.test','unused') ON CONFLICT DO NOTHING");
    mock.request.mockResolvedValue(Response.json({})); mock.submit.mockResolvedValue(undefined);
  });
  const create=(requestKey=randomUUID(), previousTrialId?:string)=>createMediaJob({userId:'workflow-user',profileId:'profile',taskId:'task',requestKey,kind:'trial',payload,previousTrialId});
  const ready=async(id:string)=>{
    const result={artifact:{filename:id+'.mp4',sha256:'a'.repeat(64),bytes:10,mime:'video/mp4'},taskIds:['provider-task']};
    await getPool().query("UPDATE public.production_jobs SET status='succeeded',result=$2,delivered_at=now() WHERE id=$1",[id,JSON.stringify(result)]);
  };
  it('deduplicates concurrent creates and rejects a changed payload under the same key', async()=>{
    const key=randomUUID();const jobs=await Promise.all([create(key),create(key)]);expect(jobs[0].id).toBe(jobs[1].id);
    await expect(createMediaJob({userId:'workflow-user',profileId:'profile',taskId:'task',requestKey:key,kind:'trial',payload:{...payload,creativePacket:{...payload.creativePacket,intent:'changed'}}})).rejects.toThrow('IDEMPOTENCY_CONFLICT');
    expect(await ownedJob('other-user',jobs[0].id)).toBeUndefined();
  });
  it('keeps an offline job queued without marking an ambiguous submission', async()=>{
    const job=await create();mock.request.mockRejectedValue(new Error('offline')); await workerTick('test-worker');
    expect((await ownedJob('workflow-user',job.id))?.status).toBe('queued');expect(mock.submit).not.toHaveBeenCalled();
  });
  it('recovers an accepted submission after timeout without a second POST', async()=>{
    const job=await create();mock.submit.mockRejectedValue(new Error('timeout'));await workerTick('a');
    await getPool().query("UPDATE public.production_jobs SET next_check_at=now() WHERE id=$1",[job.id]);mock.inspect.mockResolvedValue({state:'running'});await workerTick('b');
    expect(mock.submit).toHaveBeenCalledTimes(1);expect((await ownedJob('workflow-user',job.id))?.status).toBe('running');
  });
  it('marks missing history uncertain instead of resubmitting after a restart', async()=>{
    const job=await create();await getPool().query("UPDATE public.production_jobs SET status='running',created_at=now()-interval '5 minutes' WHERE id=$1",[job.id]);
    mock.inspect.mockResolvedValue({state:'missing'});await workerTick('worker');
    expect((await ownedJob('workflow-user',job.id))?.status).toBe('uncertain');expect(mock.submit).not.toHaveBeenCalled();
  });
  it('keeps a safe provider failure when the executor reports a generic workflow error',async()=>{
    const job=await create();await getPool().query("UPDATE public.production_jobs SET status='running',error_code='MEDIA_PROVIDER_BALANCE' WHERE id=$1",[job.id]);
    mock.inspect.mockResolvedValue({state:'history',entry:{status:{status_str:'error'}}});await workerTick('worker');
    expect(await ownedJob('workflow-user',job.id)).toMatchObject({status:'failed',error_code:'MEDIA_PROVIDER_BALANCE'});
    expect(mock.submit).not.toHaveBeenCalled();
  });
  it('uses a lease so concurrent workers submit once',async()=>{
    await create();await Promise.all([workerTick('a'),workerTick('b')]);expect(mock.submit).toHaveBeenCalledTimes(1);
  });
  it('resumes failed execution with the same job and rejects an unknown provider submission',async()=>{
    const job=await create();await getPool().query("UPDATE public.production_jobs SET status='failed' WHERE id=$1",[job.id]);
    mock.inspect.mockResolvedValue({state:'missing'});
    await getPool().query("INSERT INTO public.production_operations(job_id,operation,status) VALUES($1,'submit:0','started')",[job.id]);
    await expect(resumeJob('workflow-user',job.id)).rejects.toThrow('PROVIDER_OUTCOME_UNRESOLVED');
    await getPool().query("UPDATE public.production_operations SET status='completed',response_encrypted=$2 WHERE job_id=$1",[job.id,seal(job.id+':submit:0',{task_id:'known-provider-task'})]);
    const recovered=await resumeJob('workflow-user',job.id);
    expect(recovered.id).toBe(job.id);expect(recovered.round_id).toBe(job.round_id);expect(recovered.prompt_id).not.toBe(job.prompt_id);expect(recovered.status).toBe('queued');
    expect(mock.submit).not.toHaveBeenCalled();
  });
  it.each(['rejected','unknown','accepted','missing'])('balance recovery requires proof of non-acceptance: %s',async(mode)=>{
    const job=await create();mock.inspect.mockResolvedValue({state:'missing'});
    await getPool().query("UPDATE public.production_jobs SET status='failed',error_code='WAN_PROVIDER_BALANCE' WHERE id=$1",[job.id]);
    await getPool().query("INSERT INTO public.production_operations(job_id,operation,status) VALUES($1,'submit:0','rejected'),($1,'shot-input:0','completed')",[job.id]);
    if(mode!=='missing'){
      const request=await reserveMedia('workflow-user','video','/v1/video_generation','https://api.uni-router.net',await productionVideoUnit(job),`comfy-${job.id}-0`);
      if(mode==='rejected')await markMedia(request,'rejected');
      if(mode==='accepted')await markMedia(request,'submitted','accepted-task');
    }
    if(mode==='rejected'){
      const results=await Promise.allSettled([resumeJob('workflow-user',job.id),resumeJob('workflow-user',job.id)]);
      expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
      expect(await ownedJob('workflow-user',job.id)).toMatchObject({status:'queued',error_code:null,round_id:job.round_id});
      expect((await getPool().query('SELECT operation FROM public.production_operations WHERE job_id=$1',[job.id])).rows).toEqual([{operation:'shot-input:0'}]);
    }else{
      await expect(resumeJob('workflow-user',job.id)).rejects.toThrow('PROVIDER_OUTCOME_UNRESOLVED');
      expect(await ownedJob('workflow-user',job.id)).toMatchObject({status:'failed',error_code:'WAN_PROVIDER_BALANCE'});
    }
    expect(mock.submit).not.toHaveBeenCalled();
  });
  it('retains file-cleanup identifiers when a job is deleted',async()=>{
    const job=await create();await getPool().query('DELETE FROM public.production_jobs WHERE id=$1',[job.id]);
    const record=(await getPool().query('SELECT job_id,prompt_id FROM public.production_cleanup WHERE job_id=$1',[job.id])).rows[0];
    expect(record).toEqual({job_id:job.id,prompt_id:job.prompt_id});
  });
  it('requires delivered current trial and matching version before atomically creating final',async()=>{
    const trial=await create();await expect(approveTrial('workflow-user',trial.id,trial.payload_hash)).rejects.toThrow();
    await ready(trial.id);await expect(approveTrial('other',trial.id,trial.payload_hash)).rejects.toThrow();
    await expect(approveTrial('workflow-user',trial.id,'wrong')).rejects.toThrow();
    const finals=await Promise.all([approveTrial('workflow-user',trial.id,trial.payload_hash),approveTrial('workflow-user',trial.id,trial.payload_hash)]);
    expect(finals[0].id).toBe(finals[1].id);expect(unseal(finals[0].id,finals[0].payload_encrypted)).toEqual(payload);
    await expect(create(randomUUID(),trial.id)).rejects.toThrow('TRIAL_REVISION_CONFLICT');
  });
  it('keeps preapproval revisions in one round and refuses approval of the older trial',async()=>{
    const first=await create();await ready(first.id);const next=await create(randomUUID(),first.id);
    expect(next.round_id).toBe(first.round_id);await expect(approveTrial('workflow-user',first.id,first.payload_hash)).rejects.toThrow('STALE_TRIAL');
  });
  it('saves verified results before success, and does not count diagnostic execution as usage',async()=>{
    const id=await createDiagnostic();await getPool().query("UPDATE public.production_jobs SET status='running' WHERE id=$1",[id]);
    const bytes=Buffer.from('diagnostic artifact');const hash=createHash('sha256').update(bytes).digest('hex');
    mock.inspect.mockResolvedValue({state:'history',entry:{status:{completed:true,status_str:'success'},outputs:{'1':{gravity_result:[{artifact:{filename:id+'.png',sha256:hash,bytes:bytes.length,mime:'image/png'},taskIds:[]}]}}}});
    mock.request.mockResolvedValue(new Response(bytes));await workerTick('worker');
    expect((await getPool().query('SELECT status FROM public.production_jobs WHERE id=$1',[id])).rows[0].status).toBe('succeeded');
    expect(await readFile(path.join(root,id+'.png'))).toEqual(bytes);
    expect((await getPool().query('SELECT count(*)::int AS n FROM public.video_usage_units')).rows[0].n).toBe(0);
  });
  const repo = path.resolve(import.meta.dirname,'../../../../..');
  const python = mediaRuntime(repo).executable;
  it.skipIf(!existsSync(python))('正式多镜收集自动分析真实素材，再交付剪过的 MP4；恢复复用剪辑决定',async()=>{
    const run = promisify(execFile);
    const ffmpeg = (await run(python,['-c','import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'])).stdout.trim();
    const script = {shots:[{id:'s1',start:0,end:6},{id:'s2',start:6,end:12}]};
    const editPayload = {...payload, shots:[...payload.shots,...payload.shots],creativePacket:{...payload.creativePacket,
      source:'professional-workflow',requiresAudio:true,brief:{duration:12},script}};
    const trial = await createMediaJob({userId:'workflow-user',profileId:'p',taskId:'t',requestKey:randomUUID(),kind:'trial',payload:editPayload});
    await ready(trial.id);
    await getPool().query("UPDATE public.production_jobs SET review_status='close' WHERE id=$1",[trial.id]);
    const final = await approveTrial('workflow-user',trial.id,trial.payload_hash);
    const siteCwd = vi.spyOn(process,'cwd').mockReturnValue(path.join(repo,'apps/site'));
    const model = vi.spyOn(analysis,'executeVideoAnalysis').mockImplementation(async(_req,_user,input)=>{
      expect(input?.system).toContain('Gravity 多镜头剪辑');
      expect(input?.video).toMatch(/^data:video\/mp4;base64,/);
      expect(JSON.parse(input!.prompt).script).toEqual(script);
      return Response.json({result:JSON.stringify([
        {id:'s1',head:0,tail:12,pictureDelay:10,evidence:'保留反应'},
        {id:'s2',head:0,tail:0,pictureDelay:0,evidence:'声音先入'},
      ])});
    });
    try {
      const paths = [];
      for (const [i,color] of ['red','blue'].entries()) {
        const file = path.join(root,color+'.mp4'); paths.push(file);
        await run(ffmpeg,['-v','error','-f','lavfi','-i','color='+color+':s=160x90:r=30:d=6','-f','lavfi','-i',
          'sine=frequency='+String(440+i*440)+':duration=6','-c:v','libx264','-c:a','aac','-shortest',file]);
        await saveShot(final,i,await readFile(file),['task'+i]);
      }
      const rough = path.join(root,'rough.mp4');
      await run(ffmpeg,['-v','error','-i',paths[0],'-i',paths[1],'-filter_complex','[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1[v][a]','-map','[v]','-map','[a]',rough]);
      const bytes = await readFile(rough), hash = createHash('sha256').update(bytes).digest('hex');
      mock.inspect.mockResolvedValue({state:'history',entry:{status:{completed:true,status_str:'success'},outputs:{
        node:{gravity_result:[{artifact:{filename:final.id+'.mp4',sha256:hash,bytes:bytes.length,mime:'video/mp4',duration:12,audio:true},taskIds:['task0','task1']}]}
      }}});
      mock.request.mockImplementation(async()=>new Response(bytes));
      model.mockResolvedValueOnce(Response.json({result:JSON.stringify({missing:'缺少关键动作'})}));
      await getPool().query("UPDATE public.production_jobs SET status='collecting',next_check_at=now() WHERE id=$1",[final.id]);
      await workerTick('editor-test');
      expect(await ownedJob('workflow-user',final.id)).toMatchObject({status:'failed',error_code:'EDIT_MATERIAL_MISSING',result:null});
      expect(existsSync(path.join(root,final.id+'.mp4'))).toBe(false);
      await resumeJob('workflow-user',final.id);
      for (let attempt=0; attempt<2; attempt++) {
        await getPool().query("UPDATE public.production_jobs SET status='collecting',next_check_at=now() WHERE id=$1",[final.id]);
        await workerTick('editor-test');
        const delivered = await ownedJob('workflow-user',final.id);
        expect(delivered?.status).toBe('succeeded');
        const receipt = delivered!.result!.artifact;
        expect(receipt.duration).toBeCloseTo(12,1);
        expect(receipt.sha256).not.toBe(hash);
        expect(createHash('sha256').update(await readFile(path.join(root,receipt.filename))).digest('hex')).toBe(receipt.sha256);
      }
      expect(model).toHaveBeenCalledTimes(2);
    } finally {model.mockRestore();siteCwd.mockRestore();}
  });
  it('counts delivery once only after saved result and correct client acknowledgement',async()=>{
    const trial=await create();await ready(trial.id);
    await getPool().query("INSERT INTO public.video_usage_units(user_id,unit_key,phase) VALUES('workflow-user',$1,'trial')",[`comfy:${trial.round_id}:trial`]);
    await getPool().query("INSERT INTO public.ai_media_requests(id,user_id,kind,api_path,base_url,status,task_id,video_unit_key) VALUES($1,'workflow-user','video','/v1/video_generation','https://api.minimax.io','ready','provider-task',$2)",[randomUUID(),`comfy:${trial.round_id}:trial`]);
    await expect(acknowledgeDelivery('workflow-user',trial.id,'bad-hash')).rejects.toThrow();
    await acknowledgeDelivery('workflow-user',trial.id,'a'.repeat(64));await acknowledgeDelivery('workflow-user',trial.id,'a'.repeat(64));
    expect((await getPool().query('SELECT count(*)::int AS n FROM public.video_usage_units WHERE completed_at IS NOT NULL')).rows[0].n).toBe(1);
  });
  it('each successful trial revision counts independently before approval; final delivery counts once',async()=>{
    const deliver=async(job:Awaited<ReturnType<typeof create>>,taskId:string)=>{
      const unit=await productionVideoUnit(job);
      const request=await reserveMedia('workflow-user','video','/v1/video_generation','https://api.minimax.io',unit,`comfy-${job.id}-0`);
      await markMedia(request,'submitted',taskId);await markMedia(request,'ready');
      await getPool().query("UPDATE public.production_jobs SET status='succeeded',result=$2 WHERE id=$1",[job.id,JSON.stringify({artifact:{filename:job.id+'.mp4',sha256:'a'.repeat(64),bytes:10,mime:'video/mp4'},taskIds:[taskId]})]);
      await Promise.all([acknowledgeDelivery('workflow-user',job.id,'a'.repeat(64)),acknowledgeDelivery('workflow-user',job.id,'a'.repeat(64))]);
      return unit;
    };
    const first=await create();const firstUnit=await deliver(first,'first-trial');
    const next=await create(randomUUID(),first.id);const nextUnit=await deliver(next,'second-trial');
    expect(next.round_id).toBe(first.round_id);expect(nextUnit.key).not.toBe(firstUnit.key);
    expect((await ownedJob('workflow-user',next.id))?.approved_at).toBeNull();
    expect(await videoUsage('workflow-user')).toMatchObject({usedToday:2,pending:0});
    const final=await approveTrial('workflow-user',next.id,next.payload_hash);
    await getPool().query("UPDATE public.production_jobs SET status='succeeded',result=$2 WHERE id=$1",[final.id,JSON.stringify({artifact:{filename:final.id+'.mp4',sha256:'b'.repeat(64),bytes:10,mime:'video/mp4'},taskIds:['second-trial']})]);
    await Promise.all([acknowledgeDelivery('workflow-user',final.id,'b'.repeat(64)),acknowledgeDelivery('workflow-user',final.id,'b'.repeat(64))]);
    expect(await videoUsage('workflow-user')).toMatchObject({usedToday:3,pending:0});
  });
  it('legacy submitted trial retains its original billing unit during delivery recovery',async()=>{
    const first=await create();await ready(first.id);const old=await create(randomUUID(),first.id);
    const legacy={key:`comfy:${first.round_id}:trial`,phase:'trial' as const};
    const request=await reserveMedia('workflow-user','video','/v1/video_generation','https://api.minimax.io',legacy,`comfy-${old.id}-0`);
    await markMedia(request,'submitted','legacy-task');await markMedia(request,'ready');
    expect(await productionVideoUnit(old)).toEqual(legacy);
    expect((await productionVideoUnit(old)).key).not.toBe(`comfy:${old.id}:trial`);
  });
});
