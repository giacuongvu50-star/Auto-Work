import { afterEach,beforeEach,expect,it,vi } from "vitest";
const mock=vi.hoisted(()=>({query:vi.fn(),release:vi.fn(),send:vi.fn()}));
vi.mock("@/lib/db/client",()=>({getPool:()=>({connect:async()=>({query:mock.query,release:mock.release}),query:mock.query})}));
vi.mock("@/lib/alerts/mailer",()=>({ResendMailer:class {send=mock.send;}}));
import {requestPasswordReset,resetPassword,resetMailConfig} from "./passwordReset";
import {hashToken} from "./session";
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv("RESEND_API_KEY","test-key");vi.stubEnv("RESEND_FROM","Gravity <noreply@example.com>");vi.stubEnv("NEXT_PUBLIC_SITE_URL","https://example.com");mock.send.mockResolvedValue({id:"mail"});});
afterEach(()=>vi.unstubAllEnvs());
it("only hashed reset tokens go into storage; mail uses trusted origin and fragment",async()=>{
 mock.query.mockImplementation(async(sql:string)=>({rows:sql.startsWith("SELECT id") ? [{id:"u1"}] : sql.includes("RETURNING user_id") ? [{user_id:"u1"}] : []}));
 await requestPasswordReset("user@example.com");
 const mail=mock.send.mock.calls[0][0];
 const token=mail.text.match(/#token=(gr_[\w-]+)/)[1];
 const insert=mock.query.mock.calls.find(call=>call[0].startsWith("INSERT"))!;
 expect(insert[1][1]).toBe(hashToken(token));
 expect(insert[1]).not.toContain(token);
 expect(mail.text).toContain("https://example.com/reset-password#token=");
 expect(mock.release).toHaveBeenCalledOnce();
});
it("unregistered email does not send mail or issue a token",async()=>{
 mock.query.mockResolvedValue({rows:[]});await requestPasswordReset("absent@example.com");
 expect(mock.send).not.toHaveBeenCalled();
 expect(mock.query.mock.calls.some(call=>call[0].startsWith("INSERT"))).toBe(false);
});
it("delivery failure removes only the newly issued token",async()=>{
 mock.query.mockImplementation(async(sql:string)=>({rows:sql.startsWith("SELECT id") ? [{id:"u1"}] : sql.includes("RETURNING user_id") ? [{user_id:"u1"}] : []}));
 mock.send.mockRejectedValue(new Error("provider failure"));
 await expect(requestPasswordReset("user@example.com")).resolves.toBeUndefined();
 const deletion=mock.query.mock.calls.at(-1)!;
 expect(deletion[0]).toContain("token_hash=$2");
 expect(deletion[1]).toHaveLength(2);
});
it("expired, used or invalid reset does not change passwords or revoke sessions",async()=>{
 mock.query.mockResolvedValue({rows:[]});expect(await resetPassword("gr_test","newpass123")).toBe(false);
 expect(mock.query.mock.calls.some(call=>call[0].startsWith("UPDATE"))).toBe(false);
 expect(mock.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
});
it("reset consumes token, changes hash and revokes every session in one transaction",async()=>{
 mock.query.mockImplementation(async(sql:string)=>({rows:sql.startsWith("SELECT user_id") || sql.includes("RETURNING user_id") ? [{user_id:"u1"}] : []}));
 expect(await resetPassword("gr_test","newpass123")).toBe(true);
 const sql=mock.query.mock.calls.map(call=>call[0]);
 expect(sql.indexOf("DELETE FROM sessions WHERE user_id=$1")).toBeGreaterThan(sql.findIndex(q=>q.startsWith("UPDATE users")));
 expect(sql.at(-1)).toBe("COMMIT");
 const update=mock.query.mock.calls.find(call=>call[0].startsWith("UPDATE"))!;
 expect(update[1][0]).toMatch(/^scrypt:/);expect(update[1][0]).not.toBe("newpass123");
});
it("a concurrent consumer or replacement token cannot reset the password twice",async()=>{
 mock.query.mockImplementation(async(sql:string)=>({rows:sql.startsWith("SELECT user_id") ? [{user_id:"u1"}] : []}));
 expect(await resetPassword("gr_test","newpass123")).toBe(false);
 expect(mock.query.mock.calls.some(call=>call[0].startsWith("UPDATE"))).toBe(false);
});
it("missing mail configuration never silently falls back to console mail",()=>{
 vi.stubEnv("RESEND_API_KEY","");expect(resetMailConfig).toThrow("尚未配置");
});
it("trusted mail URL disallows embedded credentials and unsafe schemes",()=>{
 for(const url of ["https://user:secret@example.com","javascript:alert(1)","http://other.example"]){vi.stubEnv("NEXT_PUBLIC_SITE_URL",url);expect(resetMailConfig).toThrow();}
});
