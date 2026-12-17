import { randomUUID } from "node:crypto";
import { getPool } from "@/lib/db/client";
import { auditContext } from "@/lib/db/auditContext";

export const consoleActor = () => `console:${process.env.ADMIN_ACCOUNT ?? "admin"}`;
/** 输入只接受调用方明确挑选的非敏感标识，不接收 Request/FormData/异常内容。 */
export async function auditEvent(actor:string,action:string,target:string,outcome:string,requestId=randomUUID()) {
  await getPool().query("INSERT INTO public.admin_audit_events(actor,action,target,outcome,request_id) VALUES($1,$2,$3,$4,$5)",
    [actor.slice(0,200),action.slice(0,100),target.slice(0,250),outcome,requestId]);
}
export async function audited<T>(actor:string,action:string,target:string,work:()=>Promise<T>):Promise<T> {
  const requestId=randomUUID();
  // 首条事件无法落库则不开始操作。快照由触发器与业务写入一起提交。
  await auditEvent(actor,action,target,"started",requestId);
  return auditContext.run({actor,action,requestId},async()=>{
    let result:T;
    try { result=await work(); }
    catch(error) {
      await auditEvent(actor,action,target,"failed",requestId).catch(()=>{});
      throw error;
    }
    const rejected=result===false || result===null || (result && typeof result==="object" && "ok" in result && result.ok===false) || (result instanceof Response && !result.ok);
    // 业务已提交不能因汇总事件失败谎报“未保存”或丢失新会话 Cookie。
    // 事务内 changed 快照始终是实际变更依据；started 仍可用于排查中断。
    await auditEvent(actor,action,target,rejected?"rejected":"completed",requestId).catch(()=>{
      console.error("[admin-audit] 操作已返回，汇总事件写入失败",requestId);
    });
    return result;
  });
}
