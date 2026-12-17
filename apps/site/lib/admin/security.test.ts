import { afterEach, describe, expect, it, vi } from "vitest";
import { adminClientIp, adminDeviceLabel, maskedAdminSource } from "./clientSource";
import { downloadUrlError } from "./downloadPolicy";
import { sameOriginPost, adminRequestOrigin } from "./requestSecurity";
import { safeAdminReturnTo } from "./returnTo";
import { proxy } from "../../proxy";
import { NextRequest } from "next/server";
afterEach(()=>vi.unstubAllEnvs());
describe("管理员来源、下载与 CSP 边界",()=>{
  it("不信任通用转发头；专用头必须显式启用且为单值有效 IP",()=>{
    const headers=new Headers({"x-forwarded-for":"1.2.3.4","x-gravity-client-ip":"10.2.3.4"});
    expect(adminClientIp(headers)).toBe("unknown");vi.stubEnv("ADMIN_TRUST_PROXY","caddy");
    expect(adminClientIp(headers)).toBe("10.2.3.4");expect(maskedAdminSource(headers)).toBe("10.2.3.*");
    for(const value of ["1.2.3.4, 5.6.7.8","nonsense",""]){headers.set("x-gravity-client-ip",value);expect(adminClientIp(headers)).toBe("unknown");}
    headers.set("x-gravity-client-ip","2001:0DB8:0000:0000:0000:0000:0000:0001");expect(adminClientIp(headers)).toBe("2001:db8::1");
  });
  it("Windows Edge 优先于 UA 中的 Chrome；只存固定标签",()=>{
    expect(adminDeviceLabel(new Headers({"user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36 Edg/140.0"}))).toBe("Windows · Edge");
    expect(adminDeviceLabel(new Headers({"user-agent":"<script>secret</script>"}))).toBe("系统未知 · 浏览器未知");
  });
  it("官方发布与自建目录可用；同域其他仓库和路径混淆被拒",()=>{
    vi.stubEnv("NEXT_PUBLIC_SITE_URL","https://gravity.test");vi.stubEnv("ADMIN_DOWNLOAD_PREFIXES","");
    for(const value of ["","https://github.com/giacuongvu50-star/Auto-Work/releases/download/v1/Gravity.exe","https://gravity.test/downloads/1/win/Gravity%20Setup.exe"])expect(downloadUrlError(value)).toBeNull();
    for(const value of ["https://github.com/evil/gravity/releases/download/x.exe","https://gravity.test/downloadsevil/x.exe","https://gravity.test/downloads/../admin/x.exe","https://gravity.test/downloads/%2e%2e/x.exe","https://gravity.test/downloads/%252e/x.exe","https://gravity.test/downloads/a%2fb.exe","https://gravity.test/downloads/a.exe?redirect=evil","https://gravity.test/downloads/a.exe#x","https://user:pass@gravity.test/downloads/a.exe","http://gravity.test/downloads/a.exe","https://gravity.test:444/downloads/a.exe","https://gravity.test/downloads/\\evil.exe"])expect(downloadUrlError(value),value).not.toBeNull();
  });
  it("反代同源校验使用固定公网来源，不信任 Host 或内部 req.url",()=>{
    vi.stubEnv("NODE_ENV","production");vi.stubEnv("ADMIN_TRUST_PROXY","caddy");vi.stubEnv("ADMIN_PUBLIC_ORIGIN","https://gravity.test");
    const req=new Request("http://127.0.0.1:3000/api/admin/login",{method:"POST",headers:{origin:"https://gravity.test",host:"attacker.test"}});
    expect(sameOriginPost(req)).toBe(true);expect(adminRequestOrigin(req)).toBe("https://gravity.test");
    expect(sameOriginPost(new Request(req,{headers:{origin:"https://attacker.test"}}))).toBe(false);
    vi.stubEnv("ADMIN_PUBLIC_ORIGIN","");expect(sameOriginPost(req)).toBe(false);
  });
  it("本地开发按浏览器使用的回环地址检查同源，并保留工作流返回地址",()=>{
    vi.stubEnv("NODE_ENV","development");vi.stubEnv("ADMIN_PUBLIC_ORIGIN","");
    const request=new Request("http://localhost:3000/api/admin/login",{method:"POST",headers:{host:"127.0.0.1:3000",origin:"http://127.0.0.1:3000"}});
    expect(sameOriginPost(request)).toBe(true);
    expect(sameOriginPost(new Request(request,{headers:{host:"127.0.0.1:3000",origin:"http://localhost:3000"}}))).toBe(false);
    expect(safeAdminReturnTo("/admin/production/workflows")).toBe("/admin/production/workflows");
  });
  it("生产 nonce 每次独立，覆盖伪造请求头，灰度不偷偷强制",()=>{
    vi.stubEnv("NODE_ENV","production");vi.stubEnv("ADMIN_CSP_REPORT_ONLY","");
    const req=new NextRequest("https://gravity.test/admin",{headers:{"x-nonce":"attacker","content-security-policy":"script-src 'unsafe-inline'"}});
    const a=proxy(req),b=proxy(req);const csp=a.headers.get("content-security-policy")!;
    expect(csp).toContain("'nonce-");expect(csp.split(";")[1]).not.toContain("unsafe-inline");expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toBe(b.headers.get("content-security-policy"));expect(a.headers.get("x-middleware-request-x-nonce")).not.toBe("attacker");
    expect(a.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
    vi.stubEnv("ADMIN_CSP_REPORT_ONLY","1");const report=proxy(req);expect(report.headers.get("content-security-policy")).toBeNull();expect(report.headers.get("content-security-policy-report-only")).toContain("nonce-");
    expect(safeAdminReturnTo("/admin/audit?q=session.login")).toBe("/admin/audit?q=session.login");
  });
});
