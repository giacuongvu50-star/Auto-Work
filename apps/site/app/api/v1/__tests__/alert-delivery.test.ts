import {afterAll,beforeAll,beforeEach,afterEach,describe,expect,it,vi} from 'vitest';
import {isPgAvailable} from '@/lib/db/__tests__/setup';
import {cleanDb,pg,setupApiTests,teardownApiTests} from './helpers';
import {drainAlerts} from '@/lib/alerts/drain';
import {retryOutboxRow} from '@/lib/alerts/retry';
import {ResendMailer, type Mailer} from '@/lib/alerts/mailer';

afterEach(()=>vi.unstubAllEnvs());
describe.skipIf(!isPgAvailable())('告警领取与发送可靠性',()=>{
 beforeAll(setupApiTests);afterAll(teardownApiTests);beforeEach(async()=>{await cleanDb();await pg().query('TRUNCATE alert_outbox');});
 const seed=()=>pg().query(`INSERT INTO alert_outbox(id,tenant_id,event_type,recipient_email,template_key,template_vars) VALUES('alert','tenant','quota.warning','test@example.com','quota_warning','{"kind":"text","percent":80}')`);
 it('生产缺少邮件配置时不领取、不假成功',async()=>{
  await seed();vi.stubEnv('NODE_ENV','production');vi.stubEnv('RESEND_API_KEY','');
  await expect(drainAlerts()).rejects.toThrow('未配置');
  expect((await pg().query('SELECT status,attempts FROM alert_outbox')).rows[0]).toEqual({status:'pending',attempts:0});
 });
 it('两个 worker 只发一次；领取期间拒绝人工重试',async()=>{
  await seed();let started!:()=>void,release!:()=>void;
  const ready=new Promise<void>(r=>started=r),wait=new Promise<void>(r=>release=r);
  const send=vi.fn(async(_opts:Parameters<Mailer["send"]>[0])=>{started();await wait;return {id:'mail'};});
  const first=drainAlerts({mailer:{send},batchSize:1});await ready;
  expect(await retryOutboxRow('alert')).toMatchObject({ok:false,code:'busy'});
  expect((await drainAlerts({mailer:{send},batchSize:1})).processed).toBe(0);
  release();expect((await first).sent).toBe(1);expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toMatchObject({idempotencyKey:'gravity-alert/alert'});
 });
 it('过期租约恢复；旧 worker 不能覆盖新领取者',async()=>{
  await seed();let started!:()=>void,release!:()=>void;const ready=new Promise<void>(r=>started=r),wait=new Promise<void>(r=>release=r);
  const first=drainAlerts({batchSize:1,mailer:{send:async()=>{started();await wait;throw Error('迟到失败');}}});await ready;
  await pg().query("UPDATE alert_outbox SET lease_expires_at=now()-interval '1 second'");
  expect((await drainAlerts({batchSize:1,mailer:{send:async()=>({id:'same-id'})}})).sent).toBe(1);
  release();await first;expect((await pg().query('SELECT status FROM alert_outbox')).rows[0].status).toBe('sent');
 });
 it('发信失败保留重试，超幂等窗口不自动或手动重发',async()=>{
  await seed();const send=vi.fn(async()=>{throw Error('test');});
  expect((await drainAlerts({mailer:{send}})).failedRetry).toBe(1);
  await pg().query("UPDATE alert_outbox SET first_attempt_at=now()-interval '24 hours',next_attempt_at=now()");
  expect(await retryOutboxRow('alert')).toMatchObject({ok:false,code:'delivery_unknown'});
  expect((await drainAlerts({mailer:{send}})).processed).toBe(0);expect(send).toHaveBeenCalledTimes(1);
 });
});
it('Resend 发送携带稳定幂等键，响应无凭据拒绝成功',async()=>{
 const mock=vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response('{}'));
 try {await expect(new ResendMailer('test').send({to:'test@example.com',subject:'测试',html:'测试',text:'测试',idempotencyKey:'key'})).rejects.toThrow('凭据');expect(mock.mock.calls[0][1]?.headers).toMatchObject({'Idempotency-Key':'key'});} finally{mock.mockRestore();}
});
