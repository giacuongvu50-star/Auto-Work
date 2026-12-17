import { NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/admin/requireAdmin";
import { getDb } from "@/lib/db/client";
import { alertOutbox } from "@/lib/db/schema";

export const runtime = "nodejs";

/**
 * 22- §9:admin 看 outbox 积压
 * Query: status='pending' | 'sent' | 'failed_permanent'(默认 pending)
 *        limit(默认 50,最大 200)
 */
export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;

  const url = new URL(req.url);
  const status = url.searchParams.get("status") ?? "pending";
  if (!["pending", "sent", "failed_permanent"].includes(status)) {
    return NextResponse.json({ error: "status 必须是 pending|sent|failed_permanent" }, { status: 400 });
  }
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));

  const db = getDb();
  const rows = await db
    .select({
      id: alertOutbox.id,
      tenantId: alertOutbox.tenantId,
      eventType: alertOutbox.eventType,
      channel: alertOutbox.channel,
      recipientEmail: alertOutbox.recipientEmail,
      templateKey: alertOutbox.templateKey,
      status: alertOutbox.status,
      attempts: alertOutbox.attempts,
      nextAttemptAt: alertOutbox.nextAttemptAt,
      lastError: alertOutbox.lastError,
      sentAt: alertOutbox.sentAt,
      createdAt: alertOutbox.createdAt,
    })
    .from(alertOutbox)
    .where(eq(alertOutbox.status, status as "pending" | "sent" | "failed_permanent"))
    .orderBy(desc(alertOutbox.createdAt))
    .limit(limit);

  return NextResponse.json({ ok: true, count: rows.length, items: rows });
}
