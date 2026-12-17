import { NextResponse } from "next/server";
import { passwordRuleError } from "@/lib/auth/password";
import { resetPassword, RESET_TOKEN_RE } from "@/lib/auth/passwordReset";
import { sharedRequestRateLimitGate as rateLimitGate } from "@/lib/api/sharedRateLimit";
export const runtime = "nodejs";
export async function POST(req: Request) {
  const denied=await rateLimitGate(req,{name:"auth:reset-password",limit:10,windowMs:15*60_000});
  if(denied)return denied;
  let raw;
  try {raw=await req.json();} catch {return NextResponse.json({error:"请求体须为 JSON"},{status:400});}
  const token=typeof raw?.token==="string" ? raw.token : "";
  const password=typeof raw?.password==="string" ? raw.password : "";
  if(!RESET_TOKEN_RE.test(token))return NextResponse.json({error:"重置链接无效或已过期，请重新申请"},{status:400});
  const invalid=password.length>128 ? "密码最多128位字符" : passwordRuleError(password);
  if(invalid)return NextResponse.json({error:invalid},{status:400});
  try {
    if(!await resetPassword(token,password))return NextResponse.json({error:"重置链接无效或已过期，请重新申请"},{status:400});
    return NextResponse.json({ok:true},{headers:{"Cache-Control":"no-store"}});
  } catch {return NextResponse.json({error:"密码重置暂未完成，请稍后重试"},{status:503});}
}
