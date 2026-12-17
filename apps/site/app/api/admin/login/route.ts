import { auditEvent } from "@/lib/admin/audit";
import { cookies } from "next/headers";
import { createConsoleSession } from "@/lib/admin/consoleSessions";
import { adminRequestOrigin, sameOriginPost, setConsoleCookie } from "@/lib/admin/requestSecurity";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifyCredentials } from "@/lib/adminAuth";

import { sharedRateLimitGate } from "@/lib/api/sharedRateLimit";
import { adminClientIp } from "@/lib/admin/clientSource";
import { safeAdminReturnTo } from "@/lib/admin/returnTo";
import { verifyAdminOtp } from "@/lib/adminTotp";

export async function POST(req: Request) {
  if (!sameOriginPost(req)) return NextResponse.json({ error: "请求来源无效" }, { status: 403 });
  const json=req.headers.get('accept')?.includes('application/json');
  const denied = await sharedRateLimitGate(`admin:ip:${adminClientIp(req.headers)}`, 5, 15 * 60_000);
  if (denied) return denied;
  const form = await req.formData();
  const account = String(form.get("account") ?? "");
  const password = String(form.get("password") ?? "");

  if (!verifyCredentials(account, password) || !verifyAdminOtp(String(form.get("otp") ?? ""))) {
    await auditEvent("anonymous","session.login","console","rejected");
    if(json)return NextResponse.json({error:'invalid_credentials'},{status:400,headers:{'Cache-Control':'no-store'}});
    // 303:表单 POST 跳转须转成 GET,否则 307 会带着 POST 打到页面路由返回 405
    return NextResponse.redirect(new URL(`/admin?error=1&returnTo=${encodeURIComponent(safeAdminReturnTo(form.get("returnTo") || "/admin/dashboard"))}`, adminRequestOrigin(req)), 303);
  }

  if (process.env.ADMIN_TOTP_SECRET) {
    const replay = await sharedRateLimitGate(`admin:otp:${String(form.get("otp"))}`, 1, 90_000);
    if (replay) return replay;
  }
  try {
    const token = await createConsoleSession((await cookies()).get(SESSION_COOKIE)?.value, req.headers);
    const res = json?NextResponse.json({ok:true},{headers:{'Cache-Control':'no-store'}}):NextResponse.redirect(new URL(safeAdminReturnTo(form.get("returnTo") || "/admin/dashboard"), adminRequestOrigin(req)), 303);
    setConsoleCookie(res, token);return res;
  } catch { return NextResponse.json({error:"登录服务暂不可用，请稍后重试"},{status:503}); }
}
