import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from "vitest";
import {isPgAvailable} from "@/lib/db/__tests__/setup";
import {setupApiTests,teardownApiTests,pg,cleanDb} from "./helpers";
import {hashPassword,verifyPassword} from "@/lib/auth/password";
import {hashToken,createSessionIfPasswordCurrent} from "@/lib/auth/session";
import {requestPasswordReset,resetPassword} from "@/lib/auth/passwordReset";
const mock=vi.hoisted(()=>({send:vi.fn(async(_opts:{text:string})=>({id:"test"}))}));
vi.mock("@/lib/alerts/mailer",()=>({ResendMailer:class {send=mock.send;}}));
(isPgAvailable() ? describe : describe.skip)("password reset PostgreSQL transaction",()=>{
 beforeAll(setupApiTests);afterAll(async()=>{vi.unstubAllEnvs();await teardownApiTests();});
 beforeEach(async()=>{await cleanDb();vi.clearAllMocks();vi.stubEnv("RESEND_API_KEY","test");vi.stubEnv("RESEND_FROM","noreply@example.com");vi.stubEnv("NEXT_PUBLIC_SITE_URL","https://example.com");await pg().query("INSERT INTO users (id,email,password_hash) VALUES ($1,$2,$3)",["reset-user","user@example.com",await hashPassword("oldpass123")]);});
 async function issue(){await requestPasswordReset("user@example.com");return mock.send.mock.calls.at(-1)![0].text.match(/#token=(gr_[\w-]+)/)![1];}
 it("valid token works exactly once and all old sessions are invalidated",async()=>{
  await pg().query("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,now()+interval '1 day')",[hashToken("oldsession"),"reset-user"]);
  const token=await issue();expect(await resetPassword(token,"newpass123")).toBe(true);expect(await resetPassword(token,"otherpass123")).toBe(false);
  const user=await pg().query("SELECT password_hash FROM users WHERE id='reset-user'");
  expect(await verifyPassword("newpass123",user.rows[0].password_hash)).toBe(true);
  expect(await verifyPassword("oldpass123",user.rows[0].password_hash)).toBe(false);
  expect((await pg().query("SELECT * FROM sessions WHERE user_id='reset-user'")).rows).toHaveLength(0);
 });
 it("expired token cannot change password",async()=>{const token=await issue();await pg().query("UPDATE password_resets SET expires_at=now()-interval '1 minute'");expect(await resetPassword(token,"newpass123")).toBe(false);});
 it("two concurrent consumers produce only one successful reset",async()=>{const token=await issue();const results=await Promise.all([resetPassword(token,"newpass123"),resetPassword(token,"otherpass123")]);expect(results.filter(Boolean)).toHaveLength(1);});
 it("resend invalidates previous links and applies account cooldown",async()=>{const old=await issue();await requestPasswordReset("user@example.com");expect(mock.send).toHaveBeenCalledTimes(1);await pg().query("UPDATE password_resets SET created_at=now()-interval '2 minutes'");const newer=await issue();expect(await resetPassword(old,"newpass123")).toBe(false);expect(await resetPassword(newer,"newpass123")).toBe(true);});
 it("old-password login in flight cannot create a new session after reset",async()=>{const user=await pg().query("SELECT password_hash FROM users WHERE id='reset-user'");const token=await issue();await resetPassword(token,"newpass123");expect(await createSessionIfPasswordCurrent("reset-user",user.rows[0].password_hash)).toBeNull();});
});
