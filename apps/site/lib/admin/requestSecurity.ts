import { NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_TTL_MS } from "@/lib/adminAuth";
/** 反代后 req.url 可能使用内部监听地址；只从部署配置获取公网来源。 */
export function adminRequestOrigin(req:Request):string {
  const configured=process.env.ADMIN_PUBLIC_ORIGIN;
  if(configured){
    const url=new URL(configured);
    if(url.username||url.password||url.pathname!=="/"||url.search||url.hash||!['https:','http:'].includes(url.protocol))throw new Error("ADMIN_PUBLIC_ORIGIN 配置无效");
    if(process.env.NODE_ENV==="production"&&url.protocol!=="https:"&&!["localhost","127.0.0.1","[::1]"].includes(url.hostname))throw new Error("生产管理员来源须为 HTTPS");
    return url.origin;
  }
  if(process.env.NODE_ENV==="production"&&process.env.ADMIN_TRUST_PROXY==="caddy")throw new Error("反代部署必须配置 ADMIN_PUBLIC_ORIGIN");
  const url=new URL(req.url);
  // Next dev uses localhost internally even when the browser opened 127.0.0.1.
  if(process.env.NODE_ENV==="development" && ["localhost","127.0.0.1"].includes(url.hostname)){
    for(const name of ["localhost","127.0.0.1"]){
      const host=name+(url.port?":"+url.port:"");
      if(req.headers.get("host")===host)return url.protocol+"//"+host;
    }
  }
  return url.origin;
}
export function sameOriginPost(req:Request):boolean {
  try{return req.method==="POST" && new URL(req.headers.get("origin")??"").origin===adminRequestOrigin(req);}catch{return false;}
}
export function setConsoleCookie(res:NextResponse,token:string):void {
  res.cookies.set(SESSION_COOKIE,token,{httpOnly:true,sameSite:"lax",path:"/",maxAge:SESSION_TTL_MS/1000,secure:process.env.NODE_ENV==="production"});
}
export function clearConsoleCookie(res:NextResponse):void {
  res.cookies.set(SESSION_COOKIE,"",{httpOnly:true,sameSite:"lax",path:"/",maxAge:0,secure:process.env.NODE_ENV==="production"});
}
