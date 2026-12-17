import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/adminAuth";
import { getConsoleSession, revokeConsoleSession, revokeOtherConsoleSessions } from "@/lib/admin/consoleSessions";
import { adminRequestOrigin, sameOriginPost, clearConsoleCookie } from "@/lib/admin/requestSecurity";
export async function POST(req:Request){
 if(!sameOriginPost(req))return NextResponse.json({error:"请求来源无效"},{status:403});
 const token=(await cookies()).get(SESSION_COOKIE)?.value,session=await getConsoleSession(token);
 if(!session || !token)return NextResponse.redirect(new URL("/admin",adminRequestOrigin(req)),303);
 if(!session.recent)return NextResponse.redirect(new URL("/admin?reauth=1&returnTo=%2Fadmin%2Fdashboard%23security",adminRequestOrigin(req)),303);
 const form=await req.formData(),id=String(form.get("sessionId")??"");
 if(form.get("scope")==="others") {
   const count=await revokeOtherConsoleSessions(token);
   return NextResponse.redirect(new URL(`/admin/dashboard?revoked=${count}#security`,adminRequestOrigin(req)),303);
 }
 if(!/^[0-9a-f-]{36}$/.test(id))return NextResponse.json({error:"会话标识无效"},{status:400});
 const removed=await revokeConsoleSession(token,id);
 const res=NextResponse.redirect(new URL(id===session.id?"/admin":`/admin/dashboard?revoked=${removed?1:0}#security`,adminRequestOrigin(req)),303);
 if(id===session.id)clearConsoleCookie(res);return res;
}
