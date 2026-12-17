import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/admin/requireAdmin";
import { getDb } from "@/lib/db/client";
import { invoices } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 24-A §7.1:admin 列账单(支持 status 过滤) */
export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if ("response" in auth) return auth.response;
  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));

  const db = getDb();
  const baseQuery = db
    .select({
      id: invoices.id,
      userId: invoices.userId,
      subscriptionId: invoices.subscriptionId,
      periodStart: invoices.periodStart,
      periodEnd: invoices.periodEnd,
      subtotalCents: invoices.subtotalCents,
      overageCents: invoices.overageCents,
      totalCents: invoices.totalCents,
      currency: invoices.currency,
      status: invoices.status,
      issuedAt: invoices.issuedAt,
      paidAt: invoices.paidAt,
      createdAt: invoices.createdAt,
    })
    .from(invoices)
    .orderBy(desc(invoices.periodStart))
    .limit(limit);
  const rows = status
    ? await baseQuery.where(eq(invoices.status, status as "draft" | "issued" | "paid" | "void"))
    : await baseQuery;

  return NextResponse.json({ ok: true, count: rows.length, items: rows });
}
