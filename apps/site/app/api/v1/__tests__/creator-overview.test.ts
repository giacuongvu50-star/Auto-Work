import { beforeAll,afterAll,beforeEach,expect,it,describe } from 'vitest';
import { OVERVIEW_LABELS,parseVisibleCount } from '@gravity/core';
import { isPgAvailable } from '@/lib/db/__tests__/setup';
import { authedRequest,cleanDb,pg,seedUser,setActiveProfile,setupApiTests,teardownApiTests } from './helpers';
(isPgAvailable()?describe:describe.skip)('创作者周期快照服务端保存',()=>{
 beforeAll(setupApiTests);afterAll(teardownApiTests);beforeEach(cleanDb);
 it('迁移后 PATCH 与 GET 保留周期；数值篡改和跨账号数据拒绝',async()=>{
  const {token,userId}=await seedUser();await setActiveProfile(userId,'p');
  const source='a'.repeat(24);
  await pg().query(`INSERT INTO "tenant_${userId}".media_accounts(id,profile_id,channel,display_name,profile_url,created_at) VALUES($1,$2,$3,$4,$5,$6)`,['a','p','xiaohongshu','测试',`https://www.xiaohongshu.com/user/profile/${source}`,Date.now()]);
  const end=new Date(Date.now()-86400000).toISOString().slice(0,10),start=new Date(Date.parse(end)-6*86400000).toISOString().slice(0,10);
  const overview={channel:'xiaohongshu',sourceAccountId:source,capturedAt:Date.now(),period:{start,end,days:7,rawText:`统计周期 ${start.slice(5)} 至 ${end.slice(5)}`},combinedLikesFavorites:parseVisibleCount('24'),metrics:Object.fromEntries(Object.keys(OVERVIEW_LABELS).map(key=>[key,{value:0,rawText:key.endsWith('Rate')?'0%':'0'}]))};
  const {PATCH}=await import('../accounts/[id]/route');const {GET}=await import('../accounts/route');
  const patch=(data:unknown)=>PATCH(authedRequest('http://localhost/api/v1/accounts/a',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({creatorOverview:data})},token),{params:Promise.resolve({id:'a'})});
  expect((await patch(overview)).status).toBe(200);
  const listed=await (await GET(authedRequest('http://localhost/api/v1/accounts',{},token))).json();expect(listed.accounts[0].creatorOverview).toEqual(overview);
  expect((await patch({...overview,sourceAccountId:'b'.repeat(24)})).status).toBe(400);
  expect((await patch({...overview,metrics:{...overview.metrics,views:{rawText:'0',value:99}}})).status).toBe(400);
  await setActiveProfile(userId,'other');expect((await patch(overview)).status).toBe(404);
 });
});
