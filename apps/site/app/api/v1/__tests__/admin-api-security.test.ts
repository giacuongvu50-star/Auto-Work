import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { hashToken, createSession, destroySession } from "@/lib/auth/session";
import { requireAdmin, requireWrite, resolveAdminRole } from "@/lib/admin/requireAdmin";
import { POST as retryAlert } from "../admin/alerts/outbox/[id]/retry/route";
import { POST as verifyMfa } from "../admin/mfa/verify/route";
import { GET as listUsers } from "../admin/users/route";
import { POST as register } from "../auth/register/route";
import { authedRequest, cleanDb, pg, seedUser, setupApiTests, teardownApiTests } from "./helpers";
// RFC 6238 public SHA-1 test vector, for tests only.
const SECRET="GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const OTHER_SECRET="A".repeat(32); // Synthetic second test account
function code(secret=SECRET):string {
 const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits=0, acc=0;const bytes:number[]=[];
 for(const c of secret){acc=(acc<<5)|alphabet.indexOf(c);bits+=5;if(bits>=8){bits-=8;bytes.push((acc>>>bits)&255);}}
 const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30_000)));
 const digest=createHmac("sha1",Buffer.from(bytes)).update(counter).digest();
 return String((digest.readUInt32BE(digest[digest.length-1]&15)&0x7fffffff)%1_000_000).padStart(6,"0");
}
const request=(token:string,proof?:string)=>authedRequest("http://localhost/api/v1/admin/users",{headers:proof?{"x-gravity-admin-proof":proof}:{}},token);
const verify=(token:string,otp=code())=>verifyMfa(authedRequest("http://localhost/api/v1/admin/mfa/verify",{method:"POST",body:JSON.stringify({code:otp})},token));

(isPgAvailable()?describe:describe.skip)("管理员账号、会话与第二因素边界",()=>{
 beforeAll(setupApiTests); beforeEach(cleanDb); afterEach(()=>vi.unstubAllEnvs()); afterAll(teardownApiTests);
 async function owner(){const user=await seedUser();await pg().query("UPDATE users SET role='owner',can_write=true WHERE id=$1",[user.userId]);vi.stubEnv("GRAVITY_ADMIN_API_TOTP_SECRETS",JSON.stringify({[user.userId]:SECRET}));return user;}
 async function proof(token:string,otp=code()){const res=await verify(token,otp);expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("no-store");return (await res.json()).proof as string;}
 it("抢注白名单邮箱仍是普通用户，不能访问管理 API 或获取第二因素证明",async()=>{
  vi.stubEnv("GRAVITY_OWNER_EMAILS","reserved@example.com");vi.stubEnv("GRAVITY_ADMIN_EMAILS","reserved@example.com");
  const res=await register(new Request("http://localhost/api/v1/auth/register",{method:"POST",body:JSON.stringify({email:"reserved@example.com",password:"Testpassword123"})}));
  expect(res.status).toBe(201);const {token,user}=await res.json();
  expect(await resolveAdminRole(user.id)).toBeNull();
  expect((await listUsers(request(token))).status).toBe(403);expect((await verify(token)).status).toBe(403);
 });
 it("只有 Bearer 的 Owner 被拒绝；正确第二因素换取短期证明后才可读取",async()=>{
  const user=await owner();expect((await listUsers(request(user.token))).status).toBe(403);
  expect((await verify(user.token,"not-a-code")).status).toBe(403);
  const otp=code();const credential=await proof(user.token,otp);expect((await listUsers(request(user.token,credential))).status).toBe(200);
  const row=(await pg().query("SELECT *, now() AS checked_at FROM admin_api_proofs WHERE user_id=$1",[user.userId])).rows[0];
  expect(row.proof_hash).toBe(hashToken(credential));expect(JSON.stringify(row)).not.toContain(credential);expect(JSON.stringify(row)).not.toContain(SECRET);
  expect(row.expires_at.getTime()-row.checked_at.getTime()).toBeLessThanOrEqual(5*60_000);
  expect((await verify(user.token,otp)).status).toBe(429); // same TOTP cannot mint a second proof
 });
 it("证明不可转移到同用户另一个会话或另一个管理员，角色降级和密钥轮换立即生效",async()=>{
  const user=await owner();const credential=await proof(user.token);
  const second=await createSession(user.userId);expect((await listUsers(request(second,credential))).status).toBe(403);
  const other=await seedUser("other@example.com");await pg().query("UPDATE users SET role='owner' WHERE id=$1",[other.userId]);
  vi.stubEnv("GRAVITY_ADMIN_API_TOTP_SECRETS",JSON.stringify({[user.userId]:SECRET,[other.userId]:OTHER_SECRET}));
  expect((await listUsers(request(other.token,credential))).status).toBe(403);
  vi.stubEnv("GRAVITY_ADMIN_API_TOTP_SECRETS",JSON.stringify({[user.userId]:OTHER_SECRET}));
  expect((await listUsers(request(user.token,credential))).status).toBe(403);
  vi.stubEnv("GRAVITY_ADMIN_API_TOTP_SECRETS",JSON.stringify({[user.userId]:SECRET}));
  await pg().query("UPDATE users SET role='user',can_write=false WHERE id=$1",[user.userId]);
  expect((await listUsers(request(user.token,credential))).status).toBe(403);
 });
 it("证明过期拒绝，注销会话级联删除证明；未配置或畸形密钥不会回退为密码认证",async()=>{
  const user=await owner();const credential=await proof(user.token);
  await pg().query("UPDATE admin_api_proofs SET expires_at=now()-interval '1 second'");
  expect((await listUsers(request(user.token,credential))).status).toBe(403);
  await destroySession(user.token);expect((await pg().query("SELECT count(*)::int AS n FROM admin_api_proofs")).rows[0].n).toBe(0);
  expect((await listUsers(request(user.token,credential))).status).toBe(401);
  const fresh=await createSession(user.userId);
  for(const config of ["{}","bad-json",JSON.stringify({[user.userId]:"short"})]){
    vi.stubEnv("GRAVITY_ADMIN_API_TOTP_SECRETS",config);expect((await verify(fresh)).status).toBe(503);
  }
 });
 it("二次验证不会给只读管理员写权限",async()=>{
  const user=await owner();await pg().query("UPDATE users SET role='admin',can_write=false WHERE id=$1",[user.userId]);
  const credential=await proof(user.token);expect("response" in await requireAdmin(request(user.token,credential))).toBe(false);
  const result=await requireWrite(request(user.token,credential));expect("response" in result && result.response.status).toBe(403);
 });
 it("生产共享限流拒绝第六次错误验证码，不能仅靠会话无限猜测",async()=>{
  const user=await owner();vi.stubEnv("NODE_ENV","production");
  for(let i=0;i<5;i++)expect((await verify(user.token,"invalid")).status).toBe(403);
  expect((await verify(user.token,"invalid")).status).toBe(429);
 });
 it("可信 Owner 引导脚本核对固定 ID 和邮箱，错误身份或第二次引导被拒绝",async()=>{
  const user=await seedUser();
  const script=readFileSync(resolve("deploy/database/bootstrap-owner.sql"),"utf8").replace(/^\\set.*$/gm,"");
  const literal=(s:string)=>"'"+s.replaceAll("'","''")+"'";
  const bootstrap=(id:string,email:string)=>pg().query(script.replaceAll(":'user_id'",literal(id)).replaceAll(":'expected_email'",literal(email)));
  await expect(bootstrap(user.userId,"wrong@example.com")).rejects.toThrow("account ID");await pg().query("ROLLBACK");
  await bootstrap(user.userId,user.email);expect(await resolveAdminRole(user.userId)).toEqual({role:"owner",canWrite:true});
  const other=await seedUser("second@example.com");
  await expect(bootstrap(other.userId,other.email)).rejects.toThrow("owner already exists");await pg().query("ROLLBACK");
  expect(await resolveAdminRole(other.userId)).toBeNull();
 });

 it("邮件重试 API 在 MFA 后仍拒绝已发送记录并区分 404/409",async()=>{
  const user=await owner();const credential=await proof(user.token);
  await pg().query("INSERT INTO alert_outbox(id,tenant_id,event_type,recipient_email,template_key,template_vars,status,sent_at) VALUES('sent-api','t','quota','x@y.test','a','{}','sent',now()),('failed-api','t','quota','x@y.test','b','{}','failed_permanent',null)");
  const retry=(id:string,withProof=true)=>retryAlert(authedRequest(`http://localhost/api/v1/admin/alerts/outbox/${id}/retry`,{method:"POST",headers:withProof?{"x-gravity-admin-proof":credential}:{}},user.token),{params:Promise.resolve({id})});
  expect((await retry("failed-api",false)).status).toBe(403);
  expect((await retry("sent-api")).status).toBe(409);expect((await retry("missing-api")).status).toBe(404);
  expect((await retry("failed-api")).status).toBe(200);
  await pg().query("UPDATE users SET role='admin',can_write=false WHERE id=$1",[user.userId]);expect((await retry("failed-api")).status).toBe(403);
 });

});
