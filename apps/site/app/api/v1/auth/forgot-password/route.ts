import { NextResponse } from "next/server";
import { EMAIL_RE } from "@/lib/auth/password";
import { requestPasswordReset } from "@/lib/auth/passwordReset";
import { sharedRequestRateLimitGate as rateLimitGate } from "@/lib/api/sharedRateLimit";
export const runtime = "nodejs";
export async function POST(req: Request) {
  const denied = await rateLimitGate(req,{name:"auth:forgot-password",limit:5,windowMs:15*60_000});
  if(denied)return denied;
  let raw;
  try {raw=await req.json();} catch {return NextResponse.json({error:"请求体须为 JSON"},{status:400});}
  const email=typeof raw?.email==="string" ? raw.email.trim().toLowerCase() : "";
  if(email.length>254 || !EMAIL_RE.test(email))return NextResponse.json({error:"请输入有效的邮箱地址"},{status:400});
  try {await requestPasswordReset(email);}
  catch {return NextResponse.json({error:"密码找回服务暂不可用，请稍后重试"},{status:503});}
  return NextResponse.json({ok:true,message:"若该邮箱已注册，将收到密码重置邮件。请检查收件箱和垃圾邮件。"},{status:202,headers:{"Cache-Control":"no-store"}});
}
