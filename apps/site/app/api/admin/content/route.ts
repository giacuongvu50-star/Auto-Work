import { downloadUrlError } from "@/lib/admin/downloadPolicy";
import { audited, consoleActor } from "@/lib/admin/audit";
import { getConsoleSession } from "@/lib/admin/consoleSessions";
import { adminRequestOrigin, sameOriginPost } from "@/lib/admin/requestSecurity";
import { actionReturnTo, actionResultUrl } from "@/lib/admin/returnTo";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/adminAuth";
import { saveSiteContent, type SiteContent } from "@/lib/content";

export async function POST(req: Request) {
  if(!sameOriginPost(req)) return NextResponse.json({error:"请求来源无效"},{status:403});
  const form = await req.formData();
  const back=actionReturnTo(form,"/admin/dashboard#site-content");
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session=await getConsoleSession(token);
  if (!session) {
    // 303:POST → GET,避免 307 把 POST 带到页面路由返回 405
    return NextResponse.redirect(new URL(`/admin?returnTo=${encodeURIComponent(back)}`,adminRequestOrigin(req)), 303);
  }

  if(!session.recent)return NextResponse.redirect(new URL(`/admin?reauth=1&returnTo=${encodeURIComponent(back)}`,adminRequestOrigin(req)),303);
  const content: SiteContent = {
    announcement: String(form.get("announcement") ?? "").trim(),
    version: String(form.get("version") ?? "").trim() || "0.1.0",
    downloadWinUrl: String(form.get("downloadWinUrl") ?? "").trim(),
    downloadMacUrl: String(form.get("downloadMacUrl") ?? "").trim(),
  };

  const winError=downloadUrlError(content.downloadWinUrl),macError=downloadUrlError(content.downloadMacUrl);
  if (winError || macError) {
    return NextResponse.redirect(new URL(actionResultUrl(back,{error:winError?`download_win_${winError}`:`download_mac_${macError}`},form),adminRequestOrigin(req)), 303);
  }

  try {
    await audited(consoleActor(),"site.content","public",()=>saveSiteContent(content));
  } catch (err) {
    console.error("[gravity] 保存官网内容失败:", err);
    return NextResponse.redirect(new URL(actionResultUrl(back,{error:"save"},form),adminRequestOrigin(req)), 303);
  }

  return NextResponse.redirect(new URL(actionResultUrl(back,{saved:"1"},form),adminRequestOrigin(req)), 303);
}
