import { auditEvent } from "@/lib/admin/audit";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifyCredentials } from "@/lib/adminAuth";
import { getConsoleSession, refreshConsoleSession } from "@/lib/admin/consoleSessions";
import { adminRequestOrigin, sameOriginPost, setConsoleCookie } from "@/lib/admin/requestSecurity";
import { safeAdminReturnTo } from "@/lib/admin/session";
import { actionResultUrl } from "@/lib/admin/returnTo";
import { verifyAdminOtp } from "@/lib/adminTotp";
import { sharedRateLimitGate } from "@/lib/api/sharedRateLimit";
export async function POST(req:Request){
 if(!sameOriginPost(req))return NextResponse.json({error:"请求来源无效"},{status:403});
 const json=req.headers.get('accept')?.includes('application/json');
 const expired=()=>json?NextResponse.json({error:'session_expired'},{status:401,headers:{'Cache-Control':'no-store'}}):NextResponse.redirect(new URL(loginReturn,adminRequestOrigin(req)),303);
 const form=await req.formData(),returnTo=safeAdminReturnTo(form.get("returnTo"));
 const loginReturn=form.has("returnTo")?`/admin?returnTo=${encodeURIComponent(returnTo)}`:"/admin";
 const token=(await cookies()).get(SESSION_COOKIE)?.value;
 const session=await getConsoleSession(token);if(!session || !token)return expired();
 const denied=await sharedRateLimitGate(`admin:reauth:${session.id}`,5,15*60_000);if(denied)return denied;
 const otp=String(form.get("otp")??"");
 if(!verifyCredentials(String(form.get("account")??""),String(form.get("password")??"")) || !verifyAdminOtp(otp)) {
   await auditEvent("console-session","session.reauth","console","rejected");
   if(json)return NextResponse.json({error:'invalid_credentials'},{status:400,headers:{'Cache-Control':'no-store'}});
   return NextResponse.redirect(new URL(`/admin?reauth=1&error=1&returnTo=${encodeURIComponent(returnTo)}`,adminRequestOrigin(req)),303);
 }
 if(process.env.ADMIN_TOTP_SECRET){const replay=await sharedRateLimitGate(`admin:otp:${otp}`,1,90_000);if(replay)return replay;}
 const rotated=await refreshConsoleSession(token);if(!rotated)return expired();
 const res=json?NextResponse.json({ok:true},{headers:{'Cache-Control':'no-store'}}):NextResponse.redirect(new URL(actionResultUrl(returnTo,{_verified:"1"}),adminRequestOrigin(req)),303);setConsoleCookie(res,rotated);return res;
}
