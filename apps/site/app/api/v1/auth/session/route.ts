import { NextResponse } from "next/server";
import { sharedRequestRateLimitGate as rateLimitGate } from "@/lib/api/sharedRateLimit";
import { requireAuth } from "@/lib/api/requireAuth";

export const runtime = "nodejs";

/** 当前会话:客户端启动时校验令牌是否仍有效。
 *
 * 评审 #P2 安全加固:同 IP 60 次 / 分钟(客户端每 30s 探活 1 次足够;
 * 真账号正常用不到这个上限;防的是「拿假 token 反复探活」)。
 * 60 次宽限是给桌面端 + mobile web + 多设备同时在线的余量。 */
const SESSION_LIMIT = { name: "auth:session", limit: 60, windowMs: 60_000 } as const;

/** 当前会话:客户端启动时校验令牌是否仍有效 */
export async function GET(req: Request) {
  const denied = await rateLimitGate(req, SESSION_LIMIT);
  if (denied) return denied;

  const result = await requireAuth(req);
  if ("response" in result) return result.response;
  return NextResponse.json({ user: result.user });
}
