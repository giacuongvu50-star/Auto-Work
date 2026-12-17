import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPool } from "@/lib/db/client";
import { isPgAvailable } from "@/lib/db/__tests__/setup";
import { cleanDb, pg, seedUser, setupApiTests, teardownApiTests } from "./helpers";
import { getAlertPage, getInvoicePage, getPaymentPage, readRecordFilter } from "@/lib/admin/records";
import { executeDedupePreview, executePolicyPreview, previewDedupe, previewPolicy, type PolicyInput } from "@/lib/admin/operationPreview";
import { getConsoleOverview } from "@/lib/admin/consoleOverview";
import { getOutboxStats } from "@/lib/admin/queries";
import { createConsoleSession, getConsoleSession, refreshConsoleSession } from "@/lib/admin/consoleSessions";
import { seedPlans } from "@/lib/billing/seedPlans";
import { retryOutboxRow } from "@/lib/admin/mutations";
import { hashToken } from "@/lib/auth/session";
const state=vi.hoisted(()=>({token:""}));
vi.mock("next/headers",()=>({cookies:async()=>({get:()=>state.token?{value:state.token}:undefined})}));
vi.mock("next/navigation",()=>({redirect:(url:string)=>{throw new Error(`redirect:${url}`);}}));
vi.mock("next/cache",()=>({revalidatePath:vi.fn()}));
import { clearDedupeAction, setPlanEntitlementAction, setUpdatePolicyAction } from "@/lib/admin/actions";

(isPgAvailable()?describe:describe.skip)("管理员控制台五项 PostgreSQL 验收",()=>{
  beforeAll(setupApiTests);afterAll(teardownApiTests);
  beforeEach(async()=>{await cleanDb();await pg().query("TRUNCATE admin_console_sessions,alert_outbox,desktop_update_policy,plan_overrides");state.token="";});
  const filter=(values:Record<string,string>={})=>readRecordFilter(values,"",["paid","issued","draft","void","mock","live"]);
  async function alerts(userId:string){
    await pg().query("INSERT INTO alert_outbox(id,tenant_id,event_type,recipient_email,template_key,template_vars,status,last_error) VALUES('a-one',$1,'quota','notify@example.com','template',$2,'pending',null),('a-old',$1,'quota','notify@example.com','template',$2,'failed_permanent','timeout')",[userId,JSON.stringify({dedupeKey:"scope-one"})]);
    return {tenantId:userId,templateKey:"template",dedupeKey:"scope-one"};
  }
  it("管理员修改图片任务上限与视频成功额度，生效权益可恢复基线",async()=>{
    await seedPlans();state.token=await createConsoleSession();
    const {loadEntitlements}=await import("@/lib/billing/entitlements");
    for(const [field,value] of [['taskImageRequestLimit',25],['taskImageRepairLimit',8],['videoDailyQuota',5]] as const){
      const form=new FormData();form.set('planId','free');form.set('field',field);form.set('value',String(value));
      await expect(setPlanEntitlementAction(form)).rejects.toThrow('ok=saved');
      expect((await loadEntitlements('free'))?.[field]).toBe(value);
    }
    const reset=new FormData();reset.set('planId','free');reset.set('field','taskImageRequestLimit');reset.set('value','');
    await expect(setPlanEntitlementAction(reset)).rejects.toThrow('ok=saved');
    expect((await loadEntitlements('free'))?.taskImageRequestLimit).toBe(18);
  });
  it("已停用的视频尝试次数上限不可再由管理员写入",async()=>{
    await seedPlans();state.token=await createConsoleSession();
    const form=new FormData();form.set('planId','free');form.set('field','taskVideoStartLimit');form.set('value','5');
    await expect(setPlanEntitlementAction(form)).rejects.toThrow('error=invalid');
    expect(Number((await pg().query("SELECT count(*) FROM plan_overrides WHERE field='taskVideoStartLimit'")).rows[0].count)).toBe(0);
  });
  it("同次登录验证轮换保留草稿上下文，新登录不复用",async()=>{
    const token=await createConsoleSession(),before=await getConsoleSession(token),rotated=await refreshConsoleSession(token);
    expect((await getConsoleSession(rotated))?.draftScope).toBe(before?.draftScope);expect(await getConsoleSession(token)).toBeNull();
    expect((await getConsoleSession(await createConsoleSession()))?.draftScope).not.toBe(before?.draftScope);
  });
  it("过期验证回到原权益任务，写入前即停止",async()=>{
    state.token=await createConsoleSession();await pg().query("UPDATE admin_console_sessions SET verified_at=now()-interval '6 minutes' WHERE token_hash=$1",[hashToken(state.token)]);
    const form=new FormData();form.set("planId","free");form.set("field","maxProfiles");form.set("value","50");form.set("returnTo","/admin/plans?plan=free#plan-free");
    await expect(setPlanEntitlementAction(form)).rejects.toThrow("returnTo=%2Fadmin%2Fplans%3Fplan%3Dfree%23plan-free");
    expect(Number((await pg().query("SELECT count(*) FROM plan_overrides")).rows[0].count)).toBe(0);
  });
  it("61 条账单能追溯到第三页，关键词作为字面量处理",async()=>{
    const {userId}=await seedUser("history@example.com");
    await pg().query("INSERT INTO invoices(id,user_id,period_start,period_end,total_cents,status) SELECT 'invoice-'||lpad(n::text,3,'0'),$1,'2026-09-01'::timestamptz,'2026-10-01'::timestamptz,n*100,'paid' FROM generate_series(1,61)n",[userId]);
    const third=await getInvoicePage(filter({page:"3",q:"history"}));expect(third.total).toBe(61);expect(third.items).toHaveLength(11);expect(third.page).toBe(3);
    const exact=await getInvoicePage(filter({q:"invoice-001"}));expect(exact.items.map(i=>i.id)).toEqual(["invoice-001"]);
    expect((await getInvoicePage(filter({q:"%' OR 1=1 --"}))).total).toBe(0);
    expect((await getInvoicePage(filter({page:"1000000"}))).page).toBe(3);
  });
  it("账期按左闭右开区间相交，单侧日期和状态保持一致",async()=>{
    const {userId}=await seedUser("period@example.com");
    await pg().query("INSERT INTO invoices(id,user_id,period_start,period_end,total_cents,status) VALUES('prior',$1,'2026-09-01','2026-10-01',100,'paid'),('current',$1,'2026-10-01','2026-11-01',200,'issued')",[userId]);
    expect((await getInvoicePage(filter({from:"2026-10-01",to:"2026-10-01"}))).items.map(i=>i.id)).toEqual(["current"]);
    expect((await getInvoicePage(filter({to:"2026-09-30",status:"paid"}))).items.map(i=>i.id)).toEqual(["prior"]);
  });
  it("支付分页与非模拟/模拟分项均使用真实成功订单",async()=>{
    await seedPlans();const {userId}=await seedUser("payments@example.com");
    await pg().query("INSERT INTO payment_intents(id,user_id,plan_id,amount_cents,status,provider,succeeded_at) SELECT 'payment-'||lpad(n::text,3,'0'),$1,'pro',100,'succeeded',CASE WHEN n<=30 THEN 'mock' ELSE 'alipay' END,date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' FROM generate_series(1,61)n",[userId]);
    const third=await getPaymentPage(filter({page:"3"}));expect(third.total).toBe(61);expect(third.items).toHaveLength(11);
    expect((await getPaymentPage(filter({status:"live"}))).total).toBe(31);expect((await getPaymentPage(filter({status:"mock"}))).total).toBe(30);
    const overview=await getConsoleOverview(30);expect(overview.paidCents).toBe(6100);expect(overview.simulatedCents).toBe(3000);expect(overview.paidCents-overview.simulatedCents).toBe(3100);
  });
  it("只读预览不改变记录，确认按完整匹配集合执行并分类留档",async()=>{
    const {userId}=await seedUser("alerts@example.com"),target=await alerts(userId),preview=await previewDedupe(target,"session-a");expect(preview.ok).toBe(true);if(!preview.ok)return;
    expect(preview.counts).toMatchObject({pending:1,failed_permanent:1});expect((await pg().query("SELECT status FROM alert_outbox WHERE id='a-one'")).rows[0].status).toBe("pending");
    expect(await executeDedupePreview(target,preview.token,"session-a")).toEqual({ok:true,cleared:2});
    const stats=await getOutboxStats();expect(stats.deliveryFailed).toBe(0);expect(stats.released).toBe(2);
    const released=await getAlertPage("failed_permanent","released",1);expect(released.total).toBe(2);expect(released.items[0].userId).toBe(userId);expect(released.items[0].email).toBe("alerts@example.com");
  });
  it("投递完成与管理员重试并发时，不复活已发送记录",async()=>{
    const {userId}=await seedUser("race@example.com");await alerts(userId);
    const worker=await getPool().connect();let retry:Promise<unknown>|undefined;
    try{
      await worker.query("BEGIN");await worker.query("UPDATE alert_outbox SET status='sent',sent_at=now() WHERE id='a-one'");
      retry=retryOutboxRow("a-one");
      // 等待重试进入 UPDATE 的行锁，确保 SELECT 读到了提交前的 pending。
      let blocked=false;
      for(let n=0;n<100;n++){
        const waiting=await pg().query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%update%alert_outbox%'");
        if(waiting.rowCount){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,10));
      }
      expect(blocked).toBe(true);await worker.query("COMMIT");
      expect(await retry).toMatchObject({ok:false,code:"sent"});
      expect((await pg().query("SELECT status FROM alert_outbox WHERE id='a-one'")).rows[0].status).toBe("sent");
    }finally{await worker.query("ROLLBACK");worker.release();await retry;}
  });
  it("已经投递的人工释放记录仍不可重新入队",async()=>{
    const {userId}=await seedUser("sent@example.com");await alerts(userId);
    await pg().query("UPDATE alert_outbox SET status='failed_permanent',sent_at=now(),last_error='admin: clear-dedupe' WHERE id='a-one'");
    expect(await retryOutboxRow("a-one")).toMatchObject({ok:false,code:"sent"});
    expect((await pg().query("SELECT status FROM alert_outbox WHERE id='a-one'")).rows[0].status).toBe("failed_permanent");
  });
  it("去重预览后状态或集合变化，执行拒绝且不写入",async()=>{
    const {userId}=await seedUser("stale@example.com"),target=await alerts(userId),preview=await previewDedupe(target,"session-a");if(!preview.ok)throw new Error(preview.error);
    await pg().query("UPDATE alert_outbox SET status='sent',updated_at=now() WHERE id='a-one'");
    expect(await executeDedupePreview(target,preview.token,"session-a")).toEqual({ok:false});expect((await pg().query("SELECT status FROM alert_outbox WHERE id='a-one'")).rows[0].status).toBe("sent");
    expect(await executeDedupePreview(target,preview.token,"session-b")).toEqual({ok:false});
  });
  it("策略预览过期或配置并发变化不能覆盖最新策略",async()=>{
    const target:PolicyInput={minimumSupportedVersion:"1.2.3",enforce:"hard",message:"升级"},preview=await previewPolicy(target,"session-a");if(!preview.ok)throw new Error(preview.error);
    expect(await executePolicyPreview(target,preview.token,"session-b")).toBe(false);
    expect(await executePolicyPreview(target,preview.token,"session-a")).toBe(true);
    const next=await previewPolicy({...target,minimumSupportedVersion:"2.0.0"},"session-a");if(!next.ok)throw new Error(next.error);
    await pg().query("UPDATE desktop_update_policy SET minimum_supported_version='3.0.0',updated_at=now()");
    expect(await executePolicyPreview({...target,minimumSupportedVersion:"2.0.0"},next.token,"session-a")).toBe(false);
    expect((await pg().query("SELECT minimum_supported_version FROM desktop_update_policy")).rows[0].minimum_supported_version).toBe("3.0.0");
  });
  it("构造直接 POST 缺少预览证明时，两类写操作均拒绝",async()=>{
    state.token=await createConsoleSession();const form=new FormData();form.set("minimumSupportedVersion","1.2.3");form.set("enforce","hard");
    await expect(setUpdatePolicyAction(form)).rejects.toThrow("error=preview");expect((await pg().query("SELECT * FROM desktop_update_policy")).rows).toHaveLength(0);
    const {userId}=await seedUser("direct@example.com"),target=await alerts(userId);for(const [k,v]of Object.entries(target))form.set(k,v);
    await expect(clearDedupeAction(form)).rejects.toThrow("error=preview");expect((await pg().query("SELECT status FROM alert_outbox WHERE id='a-one'")).rows[0].status).toBe("pending");
  });
  it("告警分页保留投递失败分类，可找到最近 50 条之外的记录",async()=>{
    const {userId}=await seedUser("queue@example.com");await pg().query("INSERT INTO alert_outbox(id,tenant_id,event_type,recipient_email,template_key,template_vars,status,last_error) SELECT 'queue-'||lpad(n::text,3,'0'),$1,'quota','recipient@example.com','template','{}','failed_permanent','timeout' FROM generate_series(1,61)n",[userId]);
    const third=await getAlertPage("failed_permanent","delivery",3);expect(third.items).toHaveLength(11);expect(third.total).toBe(61);expect((await getOutboxStats()).deliveryFailed).toBe(61);
  });
});
