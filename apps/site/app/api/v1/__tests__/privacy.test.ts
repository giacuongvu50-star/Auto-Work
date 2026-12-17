import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {isPgAvailable} from '@/lib/db/__tests__/setup';
import {authedRequest,cleanDb,pg,seedUser,setupApiTests,teardownApiTests} from './helpers';
import {hashPassword} from '@/lib/auth/password';
import {GET,POST} from '../auth/privacy/route';

describe.skipIf(!isPgAvailable())('账号数据服务',()=>{
 beforeAll(setupApiTests);afterAll(teardownApiTests);beforeEach(cleanDb);
 const setup=async()=>{const user=await seedUser();await pg().query('UPDATE users SET password_hash=$1 WHERE id=$2',[await hashPassword('Password123'),user.userId]);return user;};
 const req=(token:string,body?:unknown)=>authedRequest('http://localhost/api/v1/auth/privacy',body?{method:'POST',body:JSON.stringify(body)}:{},token);
 it('未登录及错误密码无法导出',async()=>{
  expect((await GET(new Request('http://localhost'))).status).toBe(401);
  const {token}=await setup();expect((await POST(req(token,{action:'export',password:'wrong'}))).status).toBe(403);
 });
 it('申请与撤回是用户隔离的持久记录，不删除账号',async()=>{
  const a=await setup(),b=await seedUser('other@example.com');
  expect((await POST(req(a.token,{action:'request',password:'Password123'}))).status).toBe(400);
  expect((await POST(req(a.token,{action:'request',password:'Password123',confirmation:'申请人工注销'}))).status).toBe(200);
  expect((await (await GET(req(a.token))).json()).request.status).toBe('requested');
  expect((await (await GET(req(b.token))).json()).request).toBeNull();
  expect((await POST(req(a.token,{action:'cancel',password:'Password123'}))).status).toBe(200);
  expect((await (await GET(req(a.token))).json()).request.status).toBe('cancelled');
  expect((await pg().query('SELECT id FROM users WHERE id=$1',[a.userId])).rowCount).toBe(1);
 });
 it('导出只包含本人业务表，不包含系统凭据；不依赖活跃档案',async()=>{
  const a=await setup(),b=await seedUser('other@example.com');
  for(const [user,title] of [[a,'mine'],[b,'private-other']] as const)await pg().query(`INSERT INTO "tenant_${user.userId}".profiles(id,kind,data,created_at,updated_at) VALUES('profile','product',$1,1,1)`,[JSON.stringify({name:title})]);
  await pg().query(`INSERT INTO "tenant_${a.userId}".tenant_kv(key,value) VALUES('private-secret','secret-value')`);
  const response=await POST(req(a.token,{action:'export',password:'Password123'}));
  expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');
  const json=await response.json(),raw=JSON.stringify(json);expect(json.tables.profiles[0].data.name).toBe('mine');
  for(const secret of ['private-other','secret-value','password_hash',a.token])expect(raw).not.toContain(secret);
  expect(json.tables.app_credentials).toBeUndefined();
 });
 it('超出单表上限时明确失败，不返回截断导出',async()=>{
  const a=await setup();await pg().query(`INSERT INTO "tenant_${a.userId}".assets(id,kind,type,title,tags,created_at) SELECT 'a'||n,'real','image','测试','[]',1 FROM generate_series(1,10001)n`);
  const response=await POST(req(a.token,{action:'export',password:'Password123'}));expect(response.status).toBe(413);expect((await response.json()).error).toContain('未生成截断');
 });
});
