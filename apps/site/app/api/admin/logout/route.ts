import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/adminAuth";
import { logoutConsoleSession } from "@/lib/admin/consoleSessions";
import { adminRequestOrigin, sameOriginPost, clearConsoleCookie } from "@/lib/admin/requestSecurity";
export async function POST(req:Request){
 if(!sameOriginPost(req))return NextResponse.json({error:"请求来源无效"},{status:403});
 await logoutConsoleSession((await cookies()).get(SESSION_COOKIE)?.value);
 const res=NextResponse.redirect(new URL("/admin",adminRequestOrigin(req)),303);clearConsoleCookie(res);return res;
}
