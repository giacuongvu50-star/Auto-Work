import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";
import { invoices } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 24-A §7.1:用户查自己的账单列表 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const db = getDb();
  const rows = await db
    .select({
      id: invoices.id,
      periodStart: invoices.periodStart,
      periodEnd: invoices.periodEnd,
      subtotalCents: invoices.subtotalCents,
      overageCents: invoices.overageCents,
      totalCents: invoices.totalCents,
      currency: invoices.currency,
      status: invoices.status,
      issuedAt: invoices.issuedAt,
      paidAt: invoices.paidAt,
      invoicePdfUrl: invoices.invoicePdfUrl,
    })
    .from(invoices)
    .where(eq(invoices.userId, auth.user.id))
    .orderBy(desc(invoices.periodStart))
    .limit(50);
  return NextResponse.json({ ok: true, count: rows.length, items: rows });
}
