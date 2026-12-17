import { NextResponse } from "next/server";
import { resolveSession } from "@/lib/auth/session";

/** 从 Authorization: Bearer 头解析当前用户;未登录 / 失效返回 401 响应 */
export async function requireAuth(
  req: Request,
): Promise<{ user: { id: string; email: string } } | { response: NextResponse }> {
  const header = req.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) {
    return { response: NextResponse.json({ error: "未登录" }, { status: 401 }) };
  }
  const user = await resolveSession(token);
  if (!user) {
    return { response: NextResponse.json({ error: "会话无效或已过期" }, { status: 401 }) };
  }
  return { user };
}
