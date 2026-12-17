import { createHash, randomUUID } from "node:crypto";
import { getPool } from "@/lib/db/client";
import { hashToken } from "@/lib/auth/session";
import { adminDeviceLabel, maskedAdminSource } from "./clientSource";
import { audited, consoleActor } from "./audit";
import { issueToken, readAdminClaims } from "@/lib/adminAuth";

export interface ConsoleSession { id:string; created_at:Date; expires_at:Date; recent:boolean; last_seen_at:Date; device_label:string; source_label:string; draftScope?:string; }
const account = () => process.env.ADMIN_ACCOUNT ?? "admin";
export async function getConsoleSession(token:string|null|undefined):Promise<ConsoleSession|null>{
  const claims=readAdminClaims(token);if(!claims || !token)return null;
  const {rows}=await getPool().query<ConsoleSession & {stamp:string;needs_touch:boolean}>(`SELECT id,created_at,expires_at,last_seen_at,device_label,source_label,last_seen_at<=now()-interval '1 minute' AS needs_touch,created_at::text||'/'||expires_at::text AS stamp,
    verified_at>now()-interval '5 minutes' AS recent FROM public.admin_console_sessions
    WHERE id=$1 AND token_hash=$2 AND account=$3 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes'`,[claims.sid,hashToken(token),account()]);
  const row=rows[0];
  if (row && row.needs_touch) {
    const touched=await getPool().query("UPDATE public.admin_console_sessions SET last_seen_at=now() WHERE id=$1 AND token_hash=$2 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' RETURNING last_seen_at",[row.id,hashToken(token)]);
    if (!touched.rows[0]) return null;
    row.last_seen_at=touched.rows[0].last_seen_at;
  }
  return row ? { id:row.id,created_at:row.created_at,expires_at:row.expires_at,recent:row.recent,last_seen_at:row.last_seen_at,device_label:row.device_label,source_label:row.source_label,
    draftScope:createHash("sha256").update(`${account()}/${row.stamp}`).digest("hex") } : null;
}
async function createConsoleSessionImpl(oldToken?:string|null, headers=new Headers()):Promise<string>{
  const client=await getPool().connect();
  try{
    await client.query("BEGIN");
    const {rows:[time]}=await client.query<{expiry:Date}>("SELECT now()+interval '12 hours' AS expiry");
    const sid=randomUUID(),token=issueToken(sid,time.expiry.getTime());
    await client.query("DELETE FROM public.admin_console_sessions WHERE expires_at<=now()");
    if(oldToken)await client.query("DELETE FROM public.admin_console_sessions WHERE token_hash=$1",[hashToken(oldToken)]);
    await client.query("INSERT INTO public.admin_console_sessions(id,token_hash,account,expires_at,device_label,source_label) VALUES($1,$2,$3,$4,$5,$6)",[sid,hashToken(token),account(),time.expiry,adminDeviceLabel(headers),maskedAdminSource(headers)]);
    await client.query("COMMIT");return token;
  }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
/** Refresh rotates the cookie hash; the previous cookie cannot gain fresh privileges. */
async function refreshConsoleSessionImpl(token:string):Promise<string|null>{
  const claims=readAdminClaims(token);if(!claims)return null;
  const client=await getPool().connect();
  try{
    await client.query("BEGIN");
    const {rows:[row]}=await client.query<{expires_at:Date}>("SELECT expires_at FROM public.admin_console_sessions WHERE id=$1 AND token_hash=$2 AND account=$3 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' FOR UPDATE",[claims.sid,hashToken(token),account()]);
    if(!row){await client.query("ROLLBACK");return null;}
    // A fresh nonce is required even within the same millisecond / expiration.
    const sid=randomUUID(),rotated=issueToken(sid,row.expires_at.getTime());
    await client.query("UPDATE public.admin_console_sessions SET id=$1,token_hash=$2,verified_at=now(),last_seen_at=now() WHERE id=$3",[sid,hashToken(rotated),claims.sid]);
    await client.query("COMMIT");return rotated;
  }catch(e){await client.query("ROLLBACK").catch(()=>{});throw e;}finally{client.release();}
}
async function revokeConsoleSessionImpl(token:string,targetId:string):Promise<boolean>{
  const claims=readAdminClaims(token);if(!claims)return false;
  const {rowCount}=await getPool().query(`DELETE FROM public.admin_console_sessions WHERE id=$1 AND account=$2
    AND EXISTS (SELECT 1 FROM public.admin_console_sessions WHERE id=$3 AND token_hash=$4 AND account=$2
      AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' AND verified_at>now()-interval '5 minutes')`,[targetId,account(),claims.sid,hashToken(token)]);return rowCount===1;
}
async function logoutConsoleSessionImpl(token:string|null|undefined):Promise<void>{
  if(token)await getPool().query("DELETE FROM public.admin_console_sessions WHERE token_hash=$1",[hashToken(token)]);
}
export async function listConsoleSessions(){
  const {rows}=await getPool().query<ConsoleSession>("SELECT id,created_at,expires_at,last_seen_at,device_label,source_label,verified_at>now()-interval '5 minutes' AS recent FROM public.admin_console_sessions WHERE account=$1 AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' ORDER BY created_at DESC LIMIT 50",[account()]);return rows;
}

/** 当前会话仍有效且最近验证时，只撤销同账号其他设备。 */
async function revokeOtherConsoleSessionsImpl(token:string):Promise<number> {
  const claims=readAdminClaims(token);if(!claims)return 0;
  const {rowCount}=await getPool().query(`DELETE FROM public.admin_console_sessions WHERE account=$1 AND id<>$2
    AND EXISTS (SELECT 1 FROM public.admin_console_sessions WHERE id=$2 AND token_hash=$3 AND account=$1
      AND expires_at>now() AND last_seen_at>now()-interval '30 minutes' AND verified_at>now()-interval '5 minutes')`,[account(),claims.sid,hashToken(token)]);
  return rowCount??0;
}

export const createConsoleSession=(oldToken?:string|null,headers?:Headers)=>audited(consoleActor(),"session.login","console",()=>createConsoleSessionImpl(oldToken,headers));
export const refreshConsoleSession=(token:string)=>audited(consoleActor(),"session.reauth","console",()=>refreshConsoleSessionImpl(token));
export const revokeConsoleSession=(token:string,targetId:string)=>audited(consoleActor(),"session.revoke",targetId,()=>revokeConsoleSessionImpl(token,targetId));
export async function logoutConsoleSession(token:string|null|undefined):Promise<void> {
  // 匿名、失效和重复退出仍由 HTTP 层清 Cookie，不冒充管理员写入审计。
  const session=await getConsoleSession(token);
  if(!session)return;
  await audited(consoleActor(),"session.logout",session.id,()=>logoutConsoleSessionImpl(token));
}
export const revokeOtherConsoleSessions=(token:string)=>audited(consoleActor(),"session.revoke_others","console",()=>revokeOtherConsoleSessionsImpl(token));
