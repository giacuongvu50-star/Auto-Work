import {beforeEach,expect,it,vi} from "vitest";
const mock=vi.hoisted(()=>({reset:vi.fn(),gate:vi.fn()}));
vi.mock("@/lib/auth/passwordReset",()=>({RESET_TOKEN_RE:/^gr_[A-Za-z0-9_-]{43}$/,resetPassword:mock.reset}));
vi.mock("@/lib/api/sharedRateLimit",()=>({sharedRequestRateLimitGate:mock.gate}));
import {POST} from "./route";
const token=`gr_${"a".repeat(43)}`;
const request=(body:unknown)=>new Request("https://example.com/api/v1/auth/reset-password",{method:"POST",body:JSON.stringify(body)});
beforeEach(()=>{vi.clearAllMocks();mock.gate.mockReturnValue(null);mock.reset.mockResolvedValue(true);});
it("invalid token and weak passwords do not reach reset storage",async()=>{
 for(const body of [null,{token:"bad",password:"newpass123"},{token,password:"short"},{token,password:"a".repeat(129)}])expect((await POST(request(body))).status).toBe(400);
 expect(mock.reset).not.toHaveBeenCalled();
});
it("expired and replayed links use the same failure response",async()=>{
 mock.reset.mockResolvedValue(false);const response=await POST(request({token,password:"newpass123"}));
 expect(response.status).toBe(400);expect((await response.json()).error).toContain("无效或已过期");
});
it("successful reset returns no session or token",async()=>{
 const response=await POST(request({token,password:"newpass123"}));expect(await response.json()).toEqual({ok:true});expect(response.headers.get("Cache-Control")).toBe("no-store");
});
it("rate limit rejects before accessing reset data",async()=>{
 mock.gate.mockReturnValue(new Response(null,{status:429}));expect((await POST(request({token,password:"newpass123"}))).status).toBe(429);expect(mock.reset).not.toHaveBeenCalled();
});
