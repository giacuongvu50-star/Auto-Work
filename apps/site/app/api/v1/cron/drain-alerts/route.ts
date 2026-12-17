import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/cron/withCronAuth";
import { drainAlerts } from "@/lib/alerts/drain";

export const runtime = "nodejs";

/**
 * 22- §6 systemd timer 入口:每 1 分钟跑一次 drainAlerts
 * 鉴权:见 withCronAuth(校验 X-Cron-Secret)
 */
export async function POST(req: Request) {
  const auth = withCronAuth(req);
  if ("response" in auth) return auth.response;
  const t0 = Date.now();
  try {
    const result = await drainAlerts();
    return NextResponse.json({ ok: true, tookMs: Date.now() - t0, ...result });
  } catch (err) {
    console.error("[cron/drain-alerts]", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
