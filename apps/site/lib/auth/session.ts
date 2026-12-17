import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, getPool } from "@/lib/db/client";
import { sessions, users } from "@/lib/db/schema";

/**
 * 会话令牌:随机 32 字节(base64url),库中只存 SHA-256。
 * 有效期 30 天;logout 删除会话行。
 */

export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: string): Promise<string> {
  const token = `gt_${randomBytes(32).toString("base64url")}`;
  await getDb()
    .insert(sessions)
    .values({
      tokenHash: hashToken(token),
      userId,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });
  return token;
}

export interface SessionUser {
  id: string;
  email: string;
}

/** 令牌 → 用户;无效 / 过期返回 null */
export async function resolveSession(token: string): Promise<SessionUser | null> {
  const rows = await getDb()
    .select({ id: users.id, email: users.email, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);
  const row = rows[0];
  if (!row || row.expiresAt.getTime() < Date.now()) return null;
  return { id: row.id, email: row.email };
}

export async function destroySession(token: string): Promise<void> {
  await getDb().delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}


/** Serialize login session issuance with password changes, so an old-password
 * login already in flight cannot create a session after reset revoked them. */
export async function createSessionIfPasswordCurrent(userId:string, verifiedHash:string):Promise<string|null> {
  const client=await getPool().connect();
  try {
    await client.query("BEGIN");
    const row=await client.query<{password_hash:string}>("SELECT password_hash FROM users WHERE id=$1 FOR UPDATE",[userId]);
    if(row.rows[0]?.password_hash!==verifiedHash){await client.query("ROLLBACK");return null;}
    const token=`gt_${randomBytes(32).toString("base64url")}`;
    await client.query("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)",[hashToken(token),userId,new Date(Date.now()+SESSION_TTL_MS)]);
    await client.query("COMMIT");return token;
  } catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}
  finally {client.release();}
}
