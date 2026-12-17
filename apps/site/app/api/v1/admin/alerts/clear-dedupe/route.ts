import { audited } from "@/lib/admin/audit";
import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { requireWrite } from "@/lib/admin/requireAdmin";
import { getDb } from "@/lib/db/client";
import { alertOutbox } from "@/lib/db/schema";

export const runtime = "nodejs";

/**
 * 22- §9:admin 清 dedupeKey(让同 dedupeKey 重新可发)
 *
 * Body: { tenantId: string, templateKey: string, dedupeKey: string }
 * 找到 status IN ('pending','sent') 的 outbox,设 status='failed_permanent',
 * 实际效果是让 partial unique index 不再阻塞同 dedupeKey 新 outbox 写入。
 */
export async function POST(req: Request) {
  const auth = await requireWrite(req);
  if ("response" in auth) return auth.response;
  return audited(`api:${auth.user.id}`,"alert.clear_dedupe",new URL(req.url).pathname,async()=>{

  let body: { tenantId?: string; templateKey?: string; dedupeKey?: string };
  try {
    body = (await req.json()) as typeof body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "请求体须为 JSON 对象" }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  if (typeof body.tenantId !== "string" || !body.tenantId.trim() || typeof body.templateKey !== "string" || !body.templateKey.trim() || typeof body.dedupeKey !== "string" || !body.dedupeKey.trim()) {
    return NextResponse.json(
      { error: "tenantId / templateKey / dedupeKey 必填" },
      { status: 400 },
    );
  }

  const db = getDb();
  const updated = await db
    .update(alertOutbox)
    .set({ status: "failed_permanent", lastError: "admin: clear-dedupe", updatedAt: new Date() })
    .where(
      and(
        eq(alertOutbox.tenantId, body.tenantId),
        eq(alertOutbox.templateKey, body.templateKey),
        sql`${alertOutbox.templateVars}->>'dedupeKey' = ${body.dedupeKey}`,
      ),
    )
    .returning({ id: alertOutbox.id });

  return NextResponse.json({ ok: true, cleared: updated.length, ids: updated.map((r) => r.id) });
  });
}
