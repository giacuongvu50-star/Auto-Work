import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ credentials: vi.fn(), otp: vi.fn(), gate: vi.fn(), token: vi.fn() }));
vi.mock("@/lib/admin/audit",()=>({auditEvent:vi.fn()}));
vi.mock("@/lib/adminAuth", () => ({ verifyCredentials: mock.credentials, SESSION_COOKIE: "gravity_admin", SESSION_TTL_MS: 60_000 }));
vi.mock("@/lib/adminTotp", () => ({ verifyAdminOtp: mock.otp }));
vi.mock("@/lib/api/sharedRateLimit", () => ({ sharedRateLimitGate: mock.gate }));
vi.mock("next/headers",()=>({cookies:async()=>({get:()=>undefined})}));
vi.mock("@/lib/admin/consoleSessions",()=>({createConsoleSession:mock.token}));
import { POST } from "./route";
const request = () => {
  const form = new FormData(); form.set("account", "admin"); form.set("password", "password"); form.set("otp", "123456");
  return new Request("https://example.com/api/admin/login", { method: "POST", headers:{origin:"https://example.com"}, body: form });
};
beforeEach(() => { vi.clearAllMocks(); mock.credentials.mockReturnValue(true); mock.otp.mockReturnValue(true); mock.gate.mockResolvedValue(null); mock.token.mockResolvedValue("signed-token"); });
it("wrong password or second factor never issues a session", async () => {
  for (const field of [mock.credentials, mock.otp]) {
    field.mockReturnValueOnce(false);
    const response = await POST(request()); expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("error=1"); expect(response.headers.get("set-cookie")).toBeNull();
  }
  expect(mock.token).not.toHaveBeenCalled();
});
it("rate limit outage rejects before authentication and cookie issuance", async () => {
  mock.gate.mockResolvedValueOnce(Response.json({ error: "offline" }, { status: 503 }));
  expect((await POST(request())).status).toBe(503);
  expect(mock.credentials).not.toHaveBeenCalled(); expect(mock.token).not.toHaveBeenCalled();
});
it("valid credentials and second factor create httpOnly session", async () => {
  const response = await POST(request()); expect(response.status).toBe(303);
  expect(response.headers.get("set-cookie")).toContain("HttpOnly"); expect(mock.otp).toHaveBeenCalledWith("123456");
});
it('inline login returns only a result and sets the same protected cookie',async()=>{
 const req=request();req.headers.set('Accept','application/json');const response=await POST(req);
 expect(response.status).toBe(200);expect(await response.json()).toEqual({ok:true});expect(response.headers.get('location')).toBeNull();expect(response.headers.get('set-cookie')).toContain('HttpOnly');expect(response.headers.get('cache-control')).toBe('no-store');
});
it('inline login still rejects bad credentials and cross-origin requests',async()=>{
 const req=request();req.headers.set('Accept','application/json');mock.credentials.mockReturnValueOnce(false);
 const response=await POST(req);expect(response.status).toBe(400);expect(await response.json()).toEqual({error:'invalid_credentials'});expect(mock.token).not.toHaveBeenCalled();
 const cross=request();cross.headers.set('Accept','application/json');cross.headers.set('Origin','https://attacker.example');expect((await POST(cross)).status).toBe(403);
});
