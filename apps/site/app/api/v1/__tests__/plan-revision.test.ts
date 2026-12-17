import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { planTaskRevision } from '@gravity/core';
import { isPgAvailable } from '@/lib/db/__tests__/setup';
import { authedRequest, cleanDb, pg, seedUser, setActiveProfile, setupApiTests, teardownApiTests } from './helpers';
import { PATCH, POST } from '../plans/route';

describe.skipIf(!isPgAvailable())('原计划批量更新 API',()=>{
 beforeAll(setupApiTests);afterAll(teardownApiTests);beforeEach(cleanDb);
 async function seed(){
  const {token,userId}=await seedUser();await setActiveProfile(userId,'p');
  await pg().query(`INSERT INTO "tenant_${userId}".strategies(id,profile_id,kind,channel_priority,goals_30d,cadence,data,created_at) VALUES('s','p','A','[]','[]','[]','{}',1)`);
  const tasks=['a','b'].map(id=>({id,planId:'plan',date:'2026-10-22',channel:'zhihu' as const,format:'answer' as const,topic:'原选题',goal:'目标',status:'review' as const,contentId:'content-'+id}));
  const response=await POST(authedRequest('http://localhost/api/v1/plans',{method:'POST',body:JSON.stringify({plan:{id:'plan',strategyId:'s',createdAt:1},tasks})},token));
  expect(response.status).toBe(200);
  return {token,userId,tasks};
 }
 function request(token:string,updates:unknown,profileId='p') {return PATCH(authedRequest('http://localhost/api/v1/plans',{method:'PATCH',body:JSON.stringify({planId:'plan',profileId,updates})},token));}
 it('同任务写回，保留文案和其他任务；旧版本重试返回冲突',async()=>{
  const {token,userId,tasks}=await seed();const update={taskId:'a',expectedRevision:planTaskRevision(tasks[0]),changes:{topic:'新选题',angle:'产品实际流程'}};
  expect((await request(token,[update])).status).toBe(200);
  const {rows}=await pg().query(`SELECT id,topic,content_id,status FROM "tenant_${userId}".plan_tasks ORDER BY id`);
  expect(rows).toEqual([{id:'a',topic:'新选题',content_id:'content-a',status:'review'},{id:'b',topic:'原选题',content_id:'content-b',status:'review'}]);
  expect((await request(token,[update])).status).toBe(409);
 });
 it('批量冲突回滚，且不能跨档案或改受保护任务',async()=>{
  const {token,userId,tasks}=await seed();const updates=tasks.map(t=>({taskId:t.id,expectedRevision:planTaskRevision(t),changes:{topic:'新选题'}}));
  expect((await request(token,[updates[0],{...updates[1],expectedRevision:'stale'}])).status).toBe(409);
  expect((await pg().query(`SELECT topic FROM "tenant_${userId}".plan_tasks WHERE id='a'`)).rows[0].topic).toBe('原选题');
  expect((await request(token,updates,'other')).status).toBe(409);
  await pg().query(`UPDATE "tenant_${userId}".plan_tasks SET status='published' WHERE id='a'`);
  expect((await request(token,updates)).status).toBe(409);
 });
 it('queued 发布任务不能通过修改计划绕过',async()=>{
  const {token,userId,tasks}=await seed();
  await pg().query(`INSERT INTO "tenant_${userId}".publish_jobs(id,task_id,profile_id,account_id,channel,status,scheduled_at,payload,created_at) VALUES('job','a','p','account','zhihu','queued',1,'{}',1)`);
  expect((await request(token,[{taskId:'a',expectedRevision:planTaskRevision(tasks[0]),changes:{date:'2026-10-25'}}])).status).toBe(409);
 });
 it('未认证请求拒绝',async()=>{expect((await PATCH(new Request('http://localhost/api/v1/plans',{method:'PATCH'}))).status).toBe(401);});
});
