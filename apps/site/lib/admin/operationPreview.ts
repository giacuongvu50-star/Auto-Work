import { createHash } from "node:crypto";
import { getPool } from "@/lib/db/client";
import { signAdminPreview, verifyAdminPreviewSignature } from "@/lib/adminAuth";
import { getUpdatePolicy, type UpdatePolicy } from "@/lib/updates/repo";

export type PolicyInput = Pick<UpdatePolicy,"minimumSupportedVersion"|"enforce"|"message">;
export type DedupeInput = {tenantId:string;templateKey:string;dedupeKey:string};
type Proof = {kind:"dedupe"|"policy";session:string;target:DedupeInput|PolicyInput;fingerprint:string;expires:number};
export type PreviewResult = {ok:true;token:string;description:string;current?:PolicyInput;policy?:PolicyInput;dedupe?:DedupeInput;counts?:Record<string,number>} | {ok:false;error:string};
const fingerprint=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function encodePreview(proof: Omit<Proof,"expires">, now=Date.now()):string {
  const payload=Buffer.from(JSON.stringify({...proof,expires:now+5*60_000})).toString("base64url");
  return `${payload}.${signAdminPreview(payload)}`;
}
export function decodePreview(token:string,session:string,kind:Proof["kind"],target:Proof["target"],now=Date.now()):Proof|null {
  if(token.length>12000)return null;
  const [payload,signature,extra]=token.split(".");
  if(extra||!payload||!signature||!verifyAdminPreviewSignature(payload,signature))return null;
  try {const proof=JSON.parse(Buffer.from(payload,"base64url").toString("utf8")) as Proof;
    return proof.kind===kind&&proof.session===session&&Number.isFinite(proof.expires)&&proof.expires>now&&proof.expires<=now+5*60_000&&fingerprint(proof.target)===fingerprint(target)?proof:null;
  }catch{return null;}
}
export function readPolicyInput(form:FormData):PolicyInput|null {
  const minimumSupportedVersion=String(form.get("minimumSupportedVersion")??"").trim(),enforce=String(form.get("enforce")??""),message=String(form.get("message")??"").trim();
  if(!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(minimumSupportedVersion)||minimumSupportedVersion.length>100||!["hard","soft"].includes(enforce)||message.length>1000)return null;
  return {minimumSupportedVersion,enforce:enforce as "hard"|"soft",message};
}
export function readDedupeInput(form:FormData):DedupeInput|null {
  const tenantId=String(form.get("tenantId")??"").trim(),templateKey=String(form.get("templateKey")??"").trim(),dedupeKey=String(form.get("dedupeKey")??"").trim();
  return tenantId&&tenantId.length<=200&&templateKey&&templateKey.length<=200&&dedupeKey&&dedupeKey.length<=2000 ? {tenantId,templateKey,dedupeKey}:null;
}
const dedupeSnapshotQuery="SELECT id,status,updated_at::text AS updated FROM alert_outbox WHERE tenant_id=$1 AND template_key=$2 AND template_vars->>'dedupeKey'=$3 ORDER BY id";

export async function previewDedupe(target:DedupeInput,session:string):Promise<PreviewResult> {
  const {rows}=await getPool().query(dedupeSnapshotQuery,Object.values(target));
  if(!rows.length)return {ok:false,error:"没有匹配记录，请刷新队列。"};
  const counts:Record<string,number>={pending:0,sent:0,failed_permanent:0};for(const row of rows)counts[row.status]=(counts[row.status]??0)+1;
  return {ok:true,dedupe:target,counts,description:`当前匹配 ${rows.length} 条记录，将标记为永久失败。新事件可再次写入；不会直接重发邮件，也不表示业务异常已修复。`,token:encodePreview({kind:"dedupe",session,target,fingerprint:fingerprint(rows)})};
}
export async function previewPolicy(target:PolicyInput,session:string):Promise<PreviewResult> {
  const current=await getUpdatePolicy();
  return {ok:true,current,policy:target,description:target.enforce==="hard"?`低于 ${target.minimumSupportedVersion} 的客户端将无法继续使用受保护服务。`:`低于 ${target.minimumSupportedVersion} 的客户端将收到升级提示。`,token:encodePreview({kind:"policy",session,target,fingerprint:fingerprint(current)})};
}

/** 短事务锁住该小型操作表，连新匹配行插入也不能穿过预览复核。 */
export async function executeDedupePreview(target:DedupeInput,token:string,session:string):Promise<{ok:true;cleared:number}|{ok:false}> {
  const proof=decodePreview(token,session,"dedupe",target);if(!proof)return {ok:false};
  const client=await getPool().connect();
  try {await client.query("BEGIN");await client.query("SET LOCAL lock_timeout='3s'");await client.query("LOCK TABLE alert_outbox IN SHARE ROW EXCLUSIVE MODE");
    const {rows}=await client.query(dedupeSnapshotQuery,Object.values(target));
    if(!rows.length||fingerprint(rows)!==proof.fingerprint){await client.query("ROLLBACK");return {ok:false};}
    const result=await client.query("UPDATE alert_outbox SET status='failed_permanent',last_error='admin: clear-dedupe',updated_at=now() WHERE tenant_id=$1 AND template_key=$2 AND template_vars->>'dedupeKey'=$3",Object.values(target));
    await client.query("COMMIT");return {ok:true,cleared:result.rowCount??0};
  }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}finally{client.release();}
}
export async function executePolicyPreview(target:PolicyInput,token:string,session:string):Promise<boolean> {
  const proof=decodePreview(token,session,"policy",target);if(!proof)return false;
  const client=await getPool().connect();
  try {await client.query("BEGIN");await client.query("SET LOCAL lock_timeout='3s'");await client.query("LOCK TABLE desktop_update_policy IN SHARE ROW EXCLUSIVE MODE");
    const {rows:[row]}=await client.query("SELECT minimum_supported_version,enforce,message,updated_at FROM desktop_update_policy WHERE id=1");
    const current:UpdatePolicy={minimumSupportedVersion:row?.minimum_supported_version??"0.0.0",enforce:row?.enforce??"hard",message:row?.message??"",updatedAt:row?.updated_at??null};
    if(fingerprint(current)!==proof.fingerprint){await client.query("ROLLBACK");return false;}
    await client.query("INSERT INTO desktop_update_policy(id,minimum_supported_version,enforce,message,updated_at) VALUES(1,$1,$2,$3,now()) ON CONFLICT(id) DO UPDATE SET minimum_supported_version=excluded.minimum_supported_version,enforce=excluded.enforce,message=excluded.message,updated_at=excluded.updated_at",[target.minimumSupportedVersion,target.enforce,target.message]);
    await client.query("COMMIT");return true;
  }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}finally{client.release();}
}
