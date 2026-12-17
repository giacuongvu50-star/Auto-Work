import { audited } from "@/lib/admin/audit";
import { NextResponse } from "next/server";
import { requireWrite } from "@/lib/admin/requireAdmin";
import { retryOutbox } from "@/lib/alerts/drain";

export const runtime = "nodejs";

/** 22- §9:admin 手动重试某条 outbox(attempts=0、status=pending、next_attempt_at=now) */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireWrite(req);
  if ("response" in auth) return auth.response;
  return audited(`api:${auth.user.id}`,"alert.retry",new URL(req.url).pathname,async()=>{
  const { id } = await ctx.params;
  const result = await retryOutbox(id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error, code: result.code }, { status: result.code === "missing" ? 404 : 409 });
  }
  return NextResponse.json({ ok: true, id });
  });
}
