import {afterAll,afterEach,beforeAll,beforeEach,describe,it,expect,vi} from 'vitest';
import {isPgAvailable} from '@/lib/db/__tests__/setup';
import {setupApiTests,teardownApiTests,cleanDb,pg,seedUser} from './helpers';
import {saveAIService,resolveAIService,listAIServiceSummaries} from '@/lib/ai/serviceConfig';
import {reserveMedia,markMedia,ownedMedia,recordMediaFile} from '@/lib/ai/mediaUsage';
import {reserveVideoUnit,completeVideoUnit,videoUsage} from '@/lib/ai/videoUsage';
import {audited} from '@/lib/admin/audit';
import {seedPlans} from '@/lib/billing/seedPlans';
const suite=isPgAvailable()?describe:describe.skip;
suite('AI service persistence and concurrent media quotas',()=>{
 beforeAll(async()=>setupApiTests());afterAll(async()=>teardownApiTests());
 beforeEach(async()=>{await cleanDb();await pg().query('DELETE FROM ai_service_configs');await seedPlans();vi.stubEnv('GRAVITY_AI_CONFIG_KEY','a'.repeat(64));});afterEach(()=>vi.unstubAllEnvs());
 it('persists ciphertext and atomic redacted audit snapshots; detects conflicting edits',async()=>{
  const input={id:'qwen',key:'test-private-key',baseUrl:'https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',enabled:true,revision:0};
  await audited('test-admin','ai.service','qwen',()=>saveAIService(input));
  const row=(await pg().query('SELECT * FROM ai_service_configs')).rows[0];expect(row.key_encrypted).not.toContain(input.key);
  const audit=await pg().query("SELECT * FROM admin_audit_events WHERE action='ai.service'");expect(JSON.stringify(audit.rows)).not.toMatch(/test-private-key|key_encrypted|v1\./);expect(audit.rows.some(r=>r.outcome==='changed'&&r.after_data.enabled)).toBe(true);
  expect((await resolveAIService('qwen'))?.key).toBe(input.key);expect(JSON.stringify(await listAIServiceSummaries())).not.toContain(input.key);
  const edits=await Promise.allSettled([saveAIService({...input,key:'new-one',revision:1}),saveAIService({...input,key:'new-two',revision:1})]);expect(edits.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(edits.filter(r=>r.status==='rejected')).toHaveLength(1);
  await saveAIService({...input,key:'',revision:2,enabled:false});vi.stubEnv('DASHSCOPE_API_KEY','fallback');vi.stubEnv('DASHSCOPE_BASE_URL',input.baseUrl);expect(await resolveAIService('qwen')).toBeNull();
 });
 it('atomic daily reservation cannot overspend; query and file ownership survive failed submissions',async()=>{
  const one=await seedUser('one@example.test'),two=await seedUser('two@example.test');
  const requests=await Promise.allSettled(Array.from({length:5},()=>reserveMedia(one.userId,'video','/v2/video_generation','https://api.minimaxi.com')));const good=requests.filter(r=>r.status==='fulfilled');expect(good).toHaveLength(1);
  const id=(good[0] as PromiseFulfilledResult<string>).value;await markMedia(id,'submitted','task1');expect(await ownedMedia(two.userId,'task1',undefined)).toBeUndefined();expect((await ownedMedia(one.userId,'task1',undefined))?.id).toBe(id);
  await recordMediaFile(id,'file1');expect((await ownedMedia(one.userId,undefined,'file1'))?.id).toBe(id);expect(await ownedMedia(two.userId,undefined,'file1')).toBeUndefined();
  await markMedia(id,'rejected');await expect(reserveMedia(one.userId,'video','/v2/video_generation','https://api.minimaxi.com')).resolves.toBeTruthy();
 });
 it('Business 每天 30 次；每版试片交付计一次，成片另计且交付幂等',async()=>{
  const user=await seedUser('video@example.test');await pg().query("UPDATE users SET plan='business' WHERE id=$1",[user.userId]);
  const trial={key:'version1:trial',phase:'trial' as const},revision={key:'version2:trial',phase:'trial' as const},final={key:'version2:final',phase:'final' as const};
  const first=await reserveMedia(user.userId,'video','/v2/video_generation','https://api.minimaxi.com',trial);await markMedia(first,'submitted','t0');
  expect(await videoUsage(user.userId)).toMatchObject({dailyQuota:30,usedToday:0,pending:1});
  await expect(completeVideoUnit(user.userId,trial,['t0'])).rejects.toThrow();
  await markMedia(first,'ready');await Promise.all([completeVideoUnit(user.userId,trial,['t0']),completeVideoUnit(user.userId,trial,['t0'])]);
  await expect(reserveMedia(user.userId,'video','/v2/video_generation','https://api.minimaxi.com',trial)).rejects.toThrow();
  const second=await reserveMedia(user.userId,'video','/v2/video_generation','https://api.minimaxi.com',revision);await markMedia(second,'submitted','t1');await markMedia(second,'ready');await completeVideoUnit(user.userId,revision,['t1']);
  const shot=await reserveMedia(user.userId,'video','/v2/video_generation','https://api.minimaxi.com',final);await markMedia(shot,'submitted','full');await markMedia(shot,'ready');
  expect(await videoUsage(user.userId)).toMatchObject({usedToday:2,pending:1});
  await Promise.all([completeVideoUnit(user.userId,final,['t1','full']),completeVideoUnit(user.userId,final,['t1','full'])]);
  expect(await videoUsage(user.userId)).toMatchObject({usedToday:3,pending:0});
  await pg().query("UPDATE video_usage_units SET completed_at=now()-interval '2 days' WHERE user_id=$1",[user.userId]);await completeVideoUnit(user.userId,final,['full']);expect((await videoUsage(user.userId)).usedToday).toBe(0);
 });
 it('同一试片标识并发只能创建一个供应商请求，不能用未确认或旧标识免费重做',async()=>{
  const user=await seedUser('same-unit@example.test');await pg().query("UPDATE users SET plan='business' WHERE id=$1",[user.userId]);
  const unit={key:'same:trial',phase:'trial' as const};
  const results=await Promise.allSettled(Array.from({length:4},()=>reserveMedia(user.userId,'video','/v2/video_generation','https://api.minimaxi.com',unit)));
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect(await videoUsage(user.userId)).toMatchObject({usedToday:0,pending:1});
  const id=(results.find(r=>r.status==='fulfilled') as PromiseFulfilledResult<string>).value;
  await markMedia(id,'submitted','ready-not-confirmed');await markMedia(id,'ready');
  await expect(reserveMedia(user.userId,'video','/v2/video_generation','https://api.minimaxi.com',unit)).rejects.toThrow();
 });
 it('失败不消耗成功用量，凭证不能跨用户或轮次结算，并发占位不超过每日限额',async()=>{
  const user=await seedUser('free@example.test'),other=await seedUser('other@example.test');const unit={key:'r:trial',phase:'trial' as const};
  const id=await reserveMedia(user.userId,'video','/v2/video_generation','https://api.minimaxi.com',unit);await markMedia(id,'submitted','failed');await markMedia(id,'rejected');
  expect(await videoUsage(user.userId)).toMatchObject({usedToday:0,pending:0});
  const good=await reserveMedia(user.userId,'video','/v2/video_generation','https://api.minimaxi.com',unit);await markMedia(good,'submitted','good');await markMedia(good,'ready');
  await expect(completeVideoUnit(other.userId,unit,['good'])).rejects.toThrow();
  await expect(completeVideoUnit(user.userId,{key:'wrong:trial',phase:'trial'},['good'])).rejects.toThrow();
  await completeVideoUnit(user.userId,unit,['good']);expect((await videoUsage(user.userId)).usedToday).toBe(1);
  await expect(reserveVideoUnit(user.userId,{key:'new:trial',phase:'trial'})).rejects.toThrow();
  await expect(reserveVideoUnit(user.userId,unit)).resolves.toBeUndefined();
 });

 it('30 个阶段可以并发占位，成功交付到 30 次后才耗尽成功额度',async()=>{
  const user=await seedUser('thirty@example.test');await pg().query("UPDATE users SET plan='business' WHERE id=$1",[user.userId]);
  const attempts=await Promise.allSettled(Array.from({length:31},(_,i)=>reserveMedia(user.userId,'video','/v2/video_generation','https://api.minimaxi.com',{key:`r${i}:trial`,phase:'trial'})));
  expect(attempts.filter(r=>r.status==='fulfilled')).toHaveLength(30);expect(await videoUsage(user.userId)).toMatchObject({usedToday:0,pending:30});
  for(const [i,r] of attempts.entries())if(r.status==='fulfilled'){await markMedia(r.value,'submitted','success'+i);await markMedia(r.value,'ready');await completeVideoUnit(user.userId,{key:`r${i}:trial`,phase:'trial'},['success'+i]);}
  expect(await videoUsage(user.userId)).toMatchObject({usedToday:30,pending:0});await expect(reserveVideoUnit(user.userId,{key:'overflow:trial',phase:'trial'})).rejects.toThrow();
 });

});
