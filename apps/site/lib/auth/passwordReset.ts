import { randomBytes } from "node:crypto";
import { getPool } from "@/lib/db/client";
import { ResendMailer } from "@/lib/alerts/mailer";
import { hashToken } from "./session";
import { hashPassword } from "./password";

export const RESET_TTL_MS = 30 * 60_000;
export const RESET_TOKEN_RE = /^gr_[A-Za-z0-9_-]{43}$/;

export function resetMailConfig() {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;
  const raw = process.env.NEXT_PUBLIC_SITE_URL;
  if (!key || !from || !raw) throw new Error("密码找回邮件服务尚未配置，请稍后重试");
  const url = new URL(raw);
  if (url.username || url.password || (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost","127.0.0.1"].includes(url.hostname)))) throw new Error("密码找回邮件服务尚未配置，请稍后重试");
  return {mailer:new ResendMailer(key,from),origin:url.origin};
}

/** Acknowledge requests uniformly; never reveal whether an account exists. */
export async function requestPasswordReset(email: string) {
  const {mailer,origin} = resetMailConfig();
  const token = `gr_${randomBytes(32).toString("base64url")}`;
  const tokenHash = hashToken(token);
  const client = await getPool().connect();
  let issued = false;
  let userId: string | undefined;
  try {
    await client.query("BEGIN");
    const user = await client.query<{id:string}>("SELECT id FROM users WHERE email=$1 FOR UPDATE",[email]);
    userId = user.rows[0]?.id;
    if (userId) {
      const result = await client.query(`INSERT INTO password_resets (user_id,token_hash,expires_at) VALUES ($1,$2,$3)
        ON CONFLICT (user_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,created_at=now(),expires_at=EXCLUDED.expires_at
        WHERE password_resets.created_at < now() - interval '60 seconds' RETURNING user_id`,[userId,tokenHash,new Date(Date.now()+RESET_TTL_MS)]);
      issued = !!result.rows.length;
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK").catch(()=>{});throw error; }
  finally {client.release();}
  if (!issued || !userId) return;
  // Fragment keeps the bearer out of access logs, referrers and server rendering.
  const link = `${origin}/reset-password#token=${token}`;
  try {
    await mailer.send({to:email,subject:"重置 Gravity 登录密码",text:`你申请了重置 Gravity 密码。请在30分钟内打开以下链接：\n${link}\n链接仅可使用一次。如非本人操作，请忽略此邮件。`,html:`<p>你申请了重置 Gravity 登录密码。</p><p><a href="${link}">设置新密码</a></p><p>链接30分钟内有效，仅可使用一次。如非本人操作，请忽略此邮件。</p>`});
  } catch {
    await getPool().query("DELETE FROM password_resets WHERE user_id=$1 AND token_hash=$2",[userId,tokenHash]);
    // Do not log email, token, provider response or password. Return the same
    // acknowledgement as an unknown email; delivery monitoring uses this event.
    console.error("[auth:password-reset] email delivery failed");
  }
}

/** Lock the account, consume the unexpired token and revoke sessions atomically. */
export async function resetPassword(token: string, password: string): Promise<boolean> {
  const tokenHash = hashToken(token);
  const passwordHash = await hashPassword(password);
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const reset = await client.query<{user_id:string}>("SELECT user_id FROM password_resets WHERE token_hash=$1 AND expires_at>now()",[tokenHash]);
    const userId = reset.rows[0]?.user_id;
    if (!userId) {await client.query("ROLLBACK");return false;}
    await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[userId]);
    const consumed = await client.query("DELETE FROM password_resets WHERE user_id=$1 AND token_hash=$2 AND expires_at>now() RETURNING user_id",[userId,tokenHash]);
    if (!consumed.rows.length) {await client.query("ROLLBACK");return false;}
    await client.query("UPDATE users SET password_hash=$1 WHERE id=$2",[passwordHash,userId]);
    await client.query("DELETE FROM sessions WHERE user_id=$1",[userId]);
    await client.query("COMMIT");
    return true;
  } catch(error) {await client.query("ROLLBACK").catch(()=>{});throw error;}
  finally {client.release();}
}
