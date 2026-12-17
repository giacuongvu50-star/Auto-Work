/**
 * systemd timer 入口鉴权(22- §6.1)
 *
 * 校验 X-Cron-Secret header(常量时间比较),env CRON_SECRET 未配置时拒绝。
 * 所有 /api/v1/cron/* route handler 必须包这一层。
 */

import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function withCronAuth(req: Request): { ok: true } | { response: NextResponse } {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return {
      response: NextResponse.json(
        { error: "服务端未配置 CRON_SECRET" },
        { status: 500 },
      ),
    };
  }
  const got = req.headers.get("x-cron-secret");
  if (!got || !safeEqual(got, expected)) {
    return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  }
  return { ok: true };
}
