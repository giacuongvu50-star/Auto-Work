import { audited } from "@/lib/admin/audit";
import { NextResponse } from "next/server";
import { requireWrite } from "@/lib/admin/requireAdmin";

export const runtime = "nodejs";

/** 24-A §7.1:admin 手动触发月底出账(代调 systemd 同一 route) */
export async function POST(req: Request) {
  const auth = await requireWrite(req);
  if ("response" in auth) return auth.response;
  return audited(`api:${auth.user.id}`,"billing.close",new URL(req.url).pathname,async()=>{

  // 内部调用:走 service 内 fetch 到自家 endpoint,带上 X-Cron-Secret
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://127.0.0.1:3000";
  const secret = process.env.CRON_SECRET ?? "";
  if (!secret) {
    return NextResponse.json({ error: "服务端未配置 CRON_SECRET" }, { status: 500 });
  }
  try {
    const r = await fetch(`${baseUrl}/api/v1/cron/monthly-close`, {
      method: "POST",
      headers: { "x-cron-secret": secret },
      cache: "no-store",
    });
    const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return NextResponse.json({ ok: r.ok, status: r.status, ...body });
  } catch (err) {
    console.error("[admin/trigger-monthly-close]", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
  });
}
