import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { requireAuth } from "@/lib/api/requireAuth";
import { jsonError, readJson } from "@/lib/api/helpers";
import { sharedRateLimitGate } from "@/lib/api/sharedRateLimit";
import { getDb } from "@/lib/db/client";
import { users, privacyRequests } from "@/lib/db/schema";
import { verifyPassword } from "@/lib/auth/password";
import { exportUserData, ExportTooLargeError } from "@/lib/auth/privacy";
export const runtime="nodejs";
const headers={"Cache-Control":"no-store"};
export async function GET(req:Request) {
  const auth=await requireAuth(req); if("response" in auth)return auth.response;
  const [request]=await getDb().select({id:privacyRequests.id,status:privacyRequests.status,updatedAt:privacyRequests.updatedAt}).from(privacyRequests).where(eq(privacyRequests.userId,auth.user.id)).limit(1);
  return Response.json({request:request??null},{headers});
}
export async function POST(req:Request) {
  const auth=await requireAuth(req); if("response" in auth)return auth.response;
  const denied=await sharedRateLimitGate(`privacy:${auth.user.id}`,5,15*60_000); if(denied)return denied;
  const body=await readJson(req);
  if(!body || !["export","request","cancel"].includes(String(body.action)) || typeof body.password!=="string" || body.password.length>128)return jsonError("请填写当前密码并选择有效操作");
  const [user]=await getDb().select().from(users).where(eq(users.id,auth.user.id)).limit(1);
  if(!user || !await verifyPassword(body.password,user.passwordHash))return jsonError("当前密码不正确",403);
  if(body.action==="export") {
    try { return Response.json(await exportUserData(auth.user),{headers}); }
    catch(error) {return jsonError(error instanceof ExportTooLargeError ? error.message : "导出暂未完成，请稍后重试",error instanceof ExportTooLargeError?413:503);}
  }
  if(body.action==="request" && body.confirmation!=="申请人工注销")return jsonError("请确认申请人工注销，提交申请不会自动删除数据");
  const db=getDb();
  if(body.action==="request") {
    await db.insert(privacyRequests).values({id:randomUUID(),userId:user.id}).onConflictDoUpdate({target:privacyRequests.userId,set:{status:"requested",updatedAt:new Date()}});
  } else {
    await db.update(privacyRequests).set({status:"cancelled",updatedAt:new Date()}).where(eq(privacyRequests.userId,user.id));
  }
  return Response.json({ok:true,message:body.action==="request"?"申请已登记，账号仍可使用。工作人员会与您核对处理范围；尚未删除任何数据。":"已撤回人工注销申请"},{headers});
}
