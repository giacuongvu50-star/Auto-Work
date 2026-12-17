import { NextRequest, NextResponse } from "next/server";

/** nonce 只作用于管理文档；公开页沿用自己的 CSP。 */
export function proxy(request:NextRequest) {
  const nonce=Buffer.from(crypto.randomUUID()).toString("base64");
  const dev=process.env.NODE_ENV!=="production";
  const policy=["default-src 'self'",`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev?" 'unsafe-eval'":""}`,
    "style-src 'self' 'unsafe-inline'","img-src 'self' data:","connect-src 'self'","font-src 'self' data:",
    "object-src 'none'","base-uri 'self'","form-action 'self'","frame-ancestors 'none'"].join("; ");
  const headers=new Headers(request.headers);
  headers.set("x-nonce",nonce);headers.set("Content-Security-Policy",policy);
  const response=NextResponse.next({request:{headers}});
  response.headers.set(process.env.ADMIN_CSP_REPORT_ONLY==="1"?"Content-Security-Policy-Report-Only":"Content-Security-Policy",policy);
  response.headers.set("Cache-Control","private, no-store");
  return response;
}
export const config={matcher:["/admin/:path*"]};
