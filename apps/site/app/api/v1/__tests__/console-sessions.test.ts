import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { setupApiTests, teardownApiTests, pg } from "./helpers";
import { createConsoleSession, getConsoleSession, listConsoleSessions, refreshConsoleSession, revokeConsoleSession } from "@/lib/admin/consoleSessions";
import { issueToken, readAdminClaims } from "@/lib/adminAuth";
import { hashToken } from "@/lib/auth/session";
const state = vi.hoisted(() => ({ token: "" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => state.token ? { value: state.token } : undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (url:string) => { throw new Error(`redirect:${url}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { POST as reauth } from "@/app/api/admin/reauth/route";
import { POST as revoke } from "@/app/api/admin/sessions/revoke/route";
import { POST as logout } from "@/app/api/admin/logout/route";
import { POST as content } from "@/app/api/admin/content/route";
import { changeUserPlanAction } from "@/lib/admin/actions";
import { safeAdminReturnTo } from "@/lib/admin/session";
import {saveAIServiceAction} from '@/lib/admin/aiActions';
function req(path:string, fields:Record<string,string>={}, origin:string|null="https://example.com") {
 const form=new FormData();for(const [key,value] of Object.entries(fields))form.set(key,value);
 return new Request(`https://example.com/api/admin/${path}`,{method:"POST",headers:origin?{origin}:{},body:form});
}
async function stale(token:string){await pg().query("UPDATE admin_console_sessions SET verified_at=now()-interval '6 minutes' WHERE token_hash=$1",[hashToken(token)]);}
(isPgAvailable()?describe:describe.skip)("console session authorization PostgreSQL",()=>{
 beforeAll(setupApiTests);
 afterAll(async()=>{vi.unstubAllEnvs();await teardownApiTests();});
 beforeEach(async()=>{state.token="";await pg().query("TRUNCATE admin_console_sessions,security_rate_limits");vi.stubEnv("ADMIN_ACCOUNT","admin");vi.stubEnv("ADMIN_TOTP_SECRET","");});
 it("requires a database record and stores only the token hash",async()=>{
  expect(await getConsoleSession(issueToken())).toBeNull();state.token=await createConsoleSession();
  expect(await getConsoleSession(state.token)).toMatchObject({recent:true});
  const row=(await pg().query("SELECT * FROM admin_console_sessions")).rows[0];
  expect(row.token_hash).toBe(hashToken(state.token));expect(JSON.stringify(row)).not.toContain(state.token);
  expect(readAdminClaims("x."+"é".repeat(64))).toBeNull();
 });
 it("rotates recent verification, preserves expiry and invalidates the previous cookie",async()=>{
  const old=await createConsoleSession();const before=await getConsoleSession(old);await stale(old);
  expect((await getConsoleSession(old))?.recent).toBe(false);
  const rotated=await refreshConsoleSession(old);expect(rotated).toBeTruthy();expect(rotated).not.toBe(old);
  expect(await getConsoleSession(old)).toBeNull();expect(await refreshConsoleSession(old)).toBeNull();
  expect((await getConsoleSession(rotated))?.expires_at).toEqual(before?.expires_at);
  expect((await getConsoleSession(rotated))?.recent).toBe(true);
 });
 it("stale verification cannot revoke; fresh verification revokes immediately and is account scoped",async()=>{
  const current=await createConsoleSession(),other=await createConsoleSession();const id=readAdminClaims(other)!.sid;
  await stale(current);expect(await revokeConsoleSession(current,id)).toBe(false);expect(await getConsoleSession(other)).not.toBeNull();
  const fresh=(await refreshConsoleSession(current))!;await pg().query("UPDATE admin_console_sessions SET account='different' WHERE id=$1",[id]);
  expect(await revokeConsoleSession(fresh,id)).toBe(false);expect(await listConsoleSessions()).toHaveLength(1);
  await pg().query("UPDATE admin_console_sessions SET account='admin' WHERE id=$1",[id]);
  expect(await revokeConsoleSession(fresh,id)).toBe(true);expect(await getConsoleSession(other)).toBeNull();
 });
 it("expired rows and a cookie superseded by a new login cannot authorize",async()=>{
  const old=await createConsoleSession();const fresh=await createConsoleSession(old);expect(await getConsoleSession(old)).toBeNull();
  await pg().query("UPDATE admin_console_sessions SET expires_at=now()-interval '1 second'");expect(await getConsoleSession(fresh)).toBeNull();
 });
 it("all browser POST endpoints reject missing and cross origin before mutating",async()=>{
  state.token=await createConsoleSession();const id=readAdminClaims(state.token)!.sid;
  for(const route of [reauth,revoke,logout,content])for(const origin of [null,"https://attacker.example"]){expect((await route(req("test",{sessionId:id},origin))).status).toBe(403);}
  expect(await getConsoleSession(state.token)).not.toBeNull();
 });
 it("stale direct content POST and Server Action stop before writes",async()=>{
  state.token=await createConsoleSession();await stale(state.token);
  const response=await content(req("content",{announcement:"should not save"}));expect(response.headers.get("location")).toContain("reauth=1");
  const form=new FormData();form.set("userId","missing");form.set("plan","pro");
  await expect(changeUserPlanAction(form)).rejects.toThrow("redirect:/admin?reauth=1");
  expect((await pg().query("SELECT announcement FROM site_content WHERE id=1")).rows[0]?.announcement??"").not.toBe("should not save");
 });
 it("bad reauthentication never refreshes; correct credentials rotate cookie and constrain redirects",async()=>{
  state.token=await createConsoleSession();const old=state.token;await stale(old);
  const failed=await reauth(req("reauth",{account:"admin",password:"wrong",returnTo:"https://attacker.example"}));
  expect(failed.headers.get("set-cookie")).toBeNull();expect((await getConsoleSession(old))?.recent).toBe(false);
  const success=await reauth(req("reauth",{account:"admin",password:"gravity-admin-dev",returnTo:"//attacker.example"}));
  expect(success.headers.get("location")).toBe("https://example.com/admin/dashboard?_verified=1#security");
  expect(success.headers.get("set-cookie")).toContain("HttpOnly");expect(await getConsoleSession(old)).toBeNull();
 });
 it("revoked sessions cannot reverify, invoke a Server Action or write content",async()=>{
  state.token=await createConsoleSession();await logout(req("logout"));expect(await getConsoleSession(state.token)).toBeNull();
  expect((await reauth(req("reauth"))).headers.get("location")).toBe("https://example.com/admin");
  expect((await content(req("content"))).headers.get("location")).toBe("https://example.com/admin?returnTo=%2Fadmin%2Fdashboard%23site-content");
  await expect(changeUserPlanAction(new FormData())).rejects.toThrow("redirect:/admin");
 });
 it('inline verification rotates the cookie and only then resumes an AI configuration save',async()=>{
  state.token=await createConsoleSession();const old=state.token;await stale(old);
  const form=new FormData();for(const [key,value]of Object.entries({service:'deepseek',apiKey:'isolated-test-key',baseUrl:'https://api.deepseek.com',revision:'0',enabled:'on'}))form.set(key,value);
  expect(await saveAIServiceAction(form)).toEqual({status:'reauth'});
  expect((await pg().query('SELECT count(*)::int AS count FROM ai_service_configs')).rows[0].count).toBe(0);
  const request=req('reauth',{account:'admin',password:'gravity-admin-dev',returnTo:'/admin/ai'});request.headers.set('Accept','application/json');
  const response=await reauth(request);expect(response.status).toBe(200);expect(await response.json()).toEqual({ok:true});expect(response.headers.get('location')).toBeNull();expect(response.headers.get('cache-control')).toBe('no-store');
  const cookie=response.headers.get('set-cookie')!;expect(cookie).toContain('HttpOnly');state.token=decodeURIComponent(cookie.match(/gravity_admin=([^;]+)/)![1]);
  expect(await getConsoleSession(old)).toBeNull();expect((await getConsoleSession(state.token))?.recent).toBe(true);
  vi.stubEnv('GRAVITY_AI_CONFIG_KEY','a'.repeat(64));
  const result=await saveAIServiceAction(form);expect(result).toMatchObject({status:'saved',service:{id:'deepseek',revision:1,configured:true}});expect(JSON.stringify(result)).not.toContain('isolated-test-key');
 });
 it('inline verification reports expired sessions and rejects invalid credentials without redirects',async()=>{
  const request=()=>{const r=req('reauth',{account:'admin',password:'wrong'});r.headers.set('Accept','application/json');return r;};
  const expired=await reauth(request());expect(expired.status).toBe(401);expect(await expired.json()).toEqual({error:'session_expired'});
  state.token=await createConsoleSession();await stale(state.token);
  const bad=await reauth(request());expect(bad.status).toBe(400);expect(await bad.json()).toEqual({error:'invalid_credentials'});expect(bad.headers.get('set-cookie')).toBeNull();expect((await getConsoleSession(state.token))?.recent).toBe(false);
  const cross=request();cross.headers.set('origin','https://attacker.example');expect((await reauth(cross)).status).toBe(403);
 });
 it("revocation routes require freshness and support self logout",async()=>{
  state.token=await createConsoleSession();const id=readAdminClaims(state.token)!.sid;await stale(state.token);
  expect((await revoke(req("sessions/revoke",{sessionId:id}))).headers.get("location")).toContain("reauth=1");
  state.token=(await refreshConsoleSession(state.token))!;const freshId=readAdminClaims(state.token)!.sid;
  const result=await revoke(req("sessions/revoke",{sessionId:freshId}));expect(result.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(await getConsoleSession(state.token)).toBeNull();
 });
});
it("admin return paths cannot escape the console",()=>{
 for(const raw of ["https://evil.example/admin/dashboard","//evil.example/admin/dashboard","/admin/dashboard\\evil","/other","/admin/dashboard\n"]){expect(safeAdminReturnTo(raw)).toBe("/admin/dashboard#security");}
 expect(safeAdminReturnTo("/admin/users/test?ok=1")).toBe("/admin/users/test?ok=1");
});
