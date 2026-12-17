import { AsyncLocalStorage } from "node:async_hooks";
import type { Pool, PoolClient, QueryResult } from "pg";

export interface AuditContext { actor: string; action: string; requestId: string; }
export const auditContext = new AsyncLocalStorage<AuditContext>();

/** 每个查询的身份仅在同一物理连接的事务内生效，绝不污染连接池。 */
export function auditPool(pool: Pool): Pool {
  const context = auditContext.getStore();
  if (!context) return pool;
  const wrap = (client: PoolClient): PoolClient => {
    const query = client.query.bind(client) as (...args: unknown[]) => Promise<QueryResult>;
    let transaction = false;
    const configure = () => query("SELECT set_config('gravity.audit_actor',$1,true),set_config('gravity.audit_action',$2,true),set_config('gravity.audit_request',$3,true)", [context.actor, context.action, context.requestId]);
    return new Proxy(client, { get(target, key) {
      if (key === "release") return (error?: Error | boolean) => {
        if (transaction) void query("ROLLBACK").then(() => target.release(error), () => target.release(true));
        else target.release(error);
      };
      if (key !== "query") { const value = Reflect.get(target,key); return typeof value === "function" ? value.bind(target) : value; }
      return async (...args: unknown[]) => {
        const first = args[0];
        const sql = (typeof first === "string" ? first : (first as {text?:string})?.text ?? "").trim();
        if (/^begin\b/i.test(sql)) {
          const result = await query(...args); transaction = true; await configure(); return result;
        }
        if (transaction) {
          const result = await query(...args);
          if (/^(commit|rollback)\s*;?$/i.test(sql)) transaction = false;
          return result;
        }
        await query("BEGIN");
        try { await configure(); const result = await query(...args); await query("COMMIT"); return result; }
        catch (error) { await query("ROLLBACK").catch(() => {}); throw error; }
      };
    }});
  };
  return new Proxy(pool, { get(target,key) {
    if (key === "connect") return async () => wrap(await target.connect());
    if (key === "query") return async (...args: unknown[]) => {
      const client = wrap(await target.connect());
      try { return await (client.query as (...args: unknown[]) => Promise<QueryResult>)(...args); }
      finally { client.release(); }
    };
    const value=Reflect.get(target,key); return typeof value === "function" ? value.bind(target) : value;
  }});
}
