import { NextResponse } from "next/server";
import { destroySession } from "@/lib/auth/session";

export const runtime = "nodejs";

/** 登出:删除会话行。令牌无效也返回成功(幂等)。 */
export async function POST(req: Request) {
  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  if (token) {
    await destroySession(token);
  }
  return NextResponse.json({ ok: true });
}
