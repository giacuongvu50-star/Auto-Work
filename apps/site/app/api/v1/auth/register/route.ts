import { randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { EMAIL_RE, hashPassword, passwordRuleError } from "@/lib/auth/password";
import { hashToken, SESSION_TTL_MS } from "@/lib/auth/session";
import { createTenantSchema } from "@/lib/auth/tenant";
import { sharedRequestRateLimitGate as rateLimitGate } from "@/lib/api/sharedRateLimit";
import { getDb, getMigrationPool, isUniqueViolation } from "@/lib/db/client";
import { users } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 注册:创建账号 + 建租户 schema + 签发会话(技术方案 §3.9 / §3.10)。
 * 三者在一个事务内完成:中途失败整体回滚,不留废账号(审查 #28)。
 *
 * 评审 #P2 安全加固:任何注册请求都计数(防刷号),同 IP 5 次 / 小时。 */
const REGISTER_LIMIT = { name: "auth:register", limit: 5, windowMs: 3_600_000 } as const;

export async function POST(req: Request) {
  // 注册:任何请求都计数(包括校验失败、邮箱已注册),严格防刷号
  const denied = await rateLimitGate(req, REGISTER_LIMIT);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const raw = body as { email?: unknown; password?: unknown };
  const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  const password = typeof raw.password === "string" ? raw.password : "";

  if (!EMAIL_RE.test(email)) {
    return NextResponse.json({ error: "请输入有效的邮箱地址" }, { status: 400 });
  }
  const pwdError = passwordRuleError(password);
  if (pwdError) {
    return NextResponse.json({ error: pwdError }, { status: 400 });
  }

  // 哈希照做,避免通过响应时间侧信道探测邮箱是否已注册
  const passwordHash = await hashPassword(password);
  const existing = await getDb().select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing[0]) {
    return NextResponse.json({ error: "该邮箱已注册,请直接登录" }, { status: 409 });
  }

  const id = randomUUID();
  const token = `gt_${randomBytes(32).toString("base64url")}`;
  const client = await getMigrationPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)", [
      id,
      email,
      passwordHash,
    ]);
    await createTenantSchema(client, id);
    await client.query(
      "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
      [hashToken(token), id, new Date(Date.now() + SESSION_TTL_MS)],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    // 预检查与插入之间的竞态:唯一约束冲突视为「已注册」
    if (isUniqueViolation(err)) {
      return NextResponse.json({ error: "该邮箱已注册,请直接登录" }, { status: 409 });
    }
    throw err;
  } finally {
    client.release();
  }

  return NextResponse.json({ token, user: { id, email } }, { status: 201 });
}
