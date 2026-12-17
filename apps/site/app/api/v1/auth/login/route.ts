import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { EMAIL_RE, hashPassword, verifyPassword } from "@/lib/auth/password";
import { createSessionIfPasswordCurrent } from "@/lib/auth/session";
import { recordRate } from "@/lib/api/rateLimit";
import { sharedRequestRateLimitGate as rateLimitGate } from "@/lib/api/sharedRateLimit";
import { getDb } from "@/lib/db/client";
import { users } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 登录:校验密码签发会话;失败恒定延时并返回同一错误,防用户枚举与爆破。
 *
 * 评审 #P2 安全加固:失败次数限流(同 IP 5 次 / 分钟),
 * 成功登录后桶清零(用户输对密码就能重置限额)。
 * 用 request.credentials 区分 prefix 时 dev/prod 行为一致 —— prod 由前置 nginx
 * 加 x-forwarded-for,本机 / mock 环境由 requireAuth 网关兜底。 */
const LOGIN_LIMIT = { name: "auth:login", limit: 5, windowMs: 60_000, failureOnly: true } as const;

export async function POST(req: Request) {
  // 限流(预占 1 次):成功 / 失败后面会通过 recordRate 调整(成功清零 / 失败保留)
  const denied = await rateLimitGate(req, LOGIN_LIMIT);
  if (denied) return denied;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    recordRate(req, LOGIN_LIMIT, { ok: false });
    return NextResponse.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  const raw = body as { email?: unknown; password?: unknown };
  const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  const password = typeof raw.password === "string" ? raw.password : "";

  if (!EMAIL_RE.test(email)) {
    recordRate(req, LOGIN_LIMIT, { ok: false });
    return NextResponse.json({ error: "请输入有效的邮箱地址" }, { status: 400 });
  }

  const rows = await getDb().select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];
  // 用户不存在也走一次哈希,避免时序差异暴露邮箱是否注册
  const ok = user ? await verifyPassword(password, user.passwordHash) : (await hashPassword(password), false);
  if (!ok || !user) {
    recordRate(req, LOGIN_LIMIT, { ok: false });
    await new Promise((r) => setTimeout(r, 300));
    return NextResponse.json({ error: "邮箱或密码不正确" }, { status: 401 });
  }

  // 成功登录 → 清桶
  recordRate(req, LOGIN_LIMIT, { ok: true });
  const token = await createSessionIfPasswordCurrent(user.id,user.passwordHash);
  if(!token)return NextResponse.json({error:"邮箱或密码不正确"},{status:401});
  return NextResponse.json({ token, user: { id: user.id, email: user.email } });
}
