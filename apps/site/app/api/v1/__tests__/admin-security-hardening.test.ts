import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { cleanDb, pg, seedUser, setupApiTests, teardownApiTests } from "./helpers";
import { getDb, getPool } from "@/lib/db/client";
import { audited } from "@/lib/admin/audit";
import { createConsoleSession, getConsoleSession, refreshConsoleSession, revokeConsoleSession, revokeOtherConsoleSessions, logoutConsoleSession } from "@/lib/admin/consoleSessions";
import { retryOutbox } from "@/lib/alerts/drain";
import { retryOutboxRow } from "@/lib/admin/mutations";
import { getAuditPage } from "@/lib/admin/auditRecords";
import { readRecordFilter } from "@/lib/admin/records";
import { users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

(isPgAvailable()?describe:describe.skip)("管理员安全六项集成",()=>{
 beforeAll(setupApiTests);afterAll(teardownApiTests);afterEach(()=>vi.unstubAllEnvs());
 beforeEach(async()=>{await cleanDb();await pg().query("TRUNCATE admin_console_sessions,admin_audit_events,alert_outbox");});
 it("闲置会话不能读取、刷新或撤销其他会话；活动更新保留草稿 scope",async()=>{
   const token=await createConsoleSession(undefined,new Headers({"user-agent":"Windows Chrome/140 Edg/140"}));
   const first=(await getConsoleSession(token))!;expect(first.device_label).toBe("Windows · Edge");expect(first.expires_at.getTime()-first.created_at.getTime()).toBeLessThanOrEqual(12*3600_000+100);
   await pg().query("UPDATE admin_console_sessions SET last_seen_at=now()-interval '2 minutes' WHERE id=$1",[first.id]);
   expect((await getConsoleSession(token))?.draftScope).toBe(first.draftScope);
   const rotated=(await refreshConsoleSession(token))!;expect(await getConsoleSession(token)).toBeNull();expect((await getConsoleSession(rotated))?.draftScope).toBe(first.draftScope);
   const targetToken=await createConsoleSession();const target=(await getConsoleSession(targetToken))!;
   await pg().query("UPDATE admin_console_sessions SET last_seen_at=now()-interval '30 minutes' WHERE id<>$1",[target.id]);
   expect(await getConsoleSession(rotated)).toBeNull();expect(await refreshConsoleSession(rotated)).toBeNull();expect(await revokeConsoleSession(rotated,target.id)).toBe(false);expect(await getConsoleSession(targetToken)).not.toBeNull();
 });
 it("绝对到期不可续期；批量撤销保留当前账号当前设备，不跨账号",async()=>{
   const current=await createConsoleSession(),other=await createConsoleSession();
   vi.stubEnv("ADMIN_ACCOUNT","different");const foreign=await createConsoleSession();vi.stubEnv("ADMIN_ACCOUNT","admin");
   expect(await revokeOtherConsoleSessions(current)).toBe(1);expect(await getConsoleSession(other)).toBeNull();expect(await getConsoleSession(current)).not.toBeNull();
   vi.stubEnv("ADMIN_ACCOUNT","different");expect(await getConsoleSession(foreign)).not.toBeNull();vi.stubEnv("ADMIN_ACCOUNT","admin");
   await pg().query("UPDATE admin_console_sessions SET expires_at=now()-interval '1 second' WHERE account='admin'");expect(await refreshConsoleSession(current)).toBeNull();expect(await getConsoleSession(current)).toBeNull();
 });
 it("共享重试拒绝已发送与保留 sent_at 的释放记录",async()=>{
   await pg().query("INSERT INTO alert_outbox(id,tenant_id,event_type,recipient_email,template_key,template_vars,status,sent_at) VALUES('sent','t','quota','x@y.test','a','{}','sent',now()),('released','t','quota','x@y.test','b','{}','failed_permanent',now()),('failed','t','quota','x@y.test','c','{}','failed_permanent',null)");
   for(const fn of [retryOutbox,retryOutboxRow]){expect(await fn("sent")).toMatchObject({ok:false,code:"sent"});expect(await fn("released")).toMatchObject({ok:false,code:"sent"});expect(await fn("missing")).toMatchObject({ok:false,code:"missing"});}
   expect(await retryOutbox("failed")).toEqual({ok:true});
 });
 it("并发操作者与快照关联正确，原始口令不入库，池连接不泄漏身份",async()=>{
   const user=await seedUser();
   await Promise.all([audited("console:alice","user.plan",user.userId,()=>getDb().update(users).set({plan:"solo"}).where(eq(users.id,user.userId))),audited("api:bob","user.role",user.userId,()=>getPool().query("UPDATE users SET role='admin' WHERE id=$1",[user.userId]))]);
   const {rows}=await pg().query("SELECT * FROM admin_audit_events WHERE outcome='changed'");
   expect(rows).toHaveLength(2);expect(rows.map(r=>r.actor).sort()).toEqual(["api:bob","console:alice"]);
   for(const row of rows){expect((await pg().query("SELECT count(*)::int AS n FROM admin_audit_events WHERE request_id=$1",[row.request_id])).rows[0].n).toBe(3);expect(JSON.stringify(row)).not.toContain("test-hash-placeholder");}
   await getPool().query("UPDATE users SET role='user' WHERE id=$1",[user.userId]);const last=(await pg().query("SELECT actor FROM admin_audit_events ORDER BY created_at DESC LIMIT 1")).rows[0];expect(last.actor).toMatch(/^database:/);
 });
 it("显式事务回滚不留下 changed，Drizzle transaction 的审计跟随提交",async()=>{
   const user=await seedUser();
   await expect(audited("console:test","user.plan",user.userId,async()=>{const client=await getPool().connect();try{await client.query("BEGIN");await client.query("UPDATE users SET plan='solo' WHERE id=$1",[user.userId]);throw new Error("abort");}finally{await client.query("ROLLBACK");client.release();}})).rejects.toThrow("abort");
   expect((await pg().query("SELECT count(*)::int n FROM admin_audit_events WHERE outcome='changed'")).rows[0].n).toBe(0);
   await audited("console:tx","user.plan",user.userId,()=>getDb().transaction(async tx=>{await tx.update(users).set({plan:"solo"}).where(eq(users.id,user.userId));}));
   expect((await pg().query("SELECT actor FROM admin_audit_events WHERE outcome='changed'")).rows[0].actor).toBe("console:tx");
   const page=await getAuditPage(readRecordFilter({q:"console:tx",page:"999"},"",[]));expect(page.total).toBe(3);expect(page.page).toBe(1);
   expect((await getAuditPage(readRecordFilter({q:"' OR 1=1--"},"",[]))).total).toBe(0);
 });
 it("只改公告或更新提示仍留快照，旧下载 URL 的凭据和查询参数不入日志",async()=>{
   await pg().query("INSERT INTO site_content(id,announcement,download_win_url,download_mac_url) VALUES(1,'old','HTTPS://user:secret@download.test/a.exe?token=secret#fragment','HtTpS://user:secret@download.test/a.dmg') ON CONFLICT(id) DO UPDATE SET announcement='old',download_win_url=excluded.download_win_url");
   await pg().query("TRUNCATE admin_audit_events");
   await audited("console:editor","site.content","public",()=>getPool().query("UPDATE site_content SET announcement='new' WHERE id=1"));
   await audited("console:editor","release.policy","global",()=>getPool().query("UPDATE desktop_update_policy SET message='new message' WHERE id=1"));
   const rows=(await pg().query("SELECT * FROM admin_audit_events WHERE outcome='changed' ORDER BY created_at")).rows;
   expect(rows).toHaveLength(2);expect(rows[0].before_data.announcement).toBe("old");expect(rows[0].after_data.announcement).toBe("new");expect(rows[1].after_data.message).toBe("new message");expect(JSON.stringify(rows)).not.toContain("secret");
 });
 it("汇总写入失败仍返回已提交的新令牌；会话本身有事务快照",async()=>{
   await pg().query(`CREATE FUNCTION public.test_fail_completion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.outcome='completed' THEN RAISE EXCEPTION 'completion offline'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER test_fail_completion BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION public.test_fail_completion()`);
   const log=vi.spyOn(console,"error").mockImplementation(()=>{});
   try {
     const token=await createConsoleSession();expect(await getConsoleSession(token)).not.toBeNull();
     const rotated=await refreshConsoleSession(token);expect(rotated).not.toBeNull();expect(await getConsoleSession(rotated)).not.toBeNull();expect(await getConsoleSession(token)).toBeNull();
     expect((await pg().query("SELECT count(*)::int n FROM admin_audit_events WHERE outcome='changed' AND target LIKE 'admin_console_sessions:%'")).rows[0].n).toBe(2);
   } finally { log.mockRestore();await pg().query("DROP TRIGGER test_fail_completion ON admin_audit_events; DROP FUNCTION public.test_fail_completion()"); }
 });

 it("匿名、失效和重复退出不冒充管理员写审计；有效退出仍留痕",async()=>{
   for(const token of [undefined,null,"invalid-cookie"])await logoutConsoleSession(token);
   expect((await pg().query("SELECT count(*)::int n FROM admin_audit_events")).rows[0].n).toBe(0);
   const token=await createConsoleSession();await pg().query("TRUNCATE admin_audit_events");
   await logoutConsoleSession(token);expect(await getConsoleSession(token)).toBeNull();
   const count=(await pg().query("SELECT count(*)::int n FROM admin_audit_events WHERE action='session.logout'")).rows[0].n;expect(count).toBe(3);
   await logoutConsoleSession(token);expect((await pg().query("SELECT count(*)::int n FROM admin_audit_events")).rows[0].n).toBe(count);
 });

});
