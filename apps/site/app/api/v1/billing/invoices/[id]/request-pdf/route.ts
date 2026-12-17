import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";
import { invoices, plans, subscriptions, users } from "@/lib/db/schema";
import { generateInvoicePdf } from "@/lib/billing/pdf";

export const runtime = "nodejs";

/** 24-A §7.1:用户申请发票 PDF(同步生成 + 落库 invoice_pdf_url)
 *
 * 简化:v1 把 PDF base64 直接存 invoices.invoice_pdf_url(invoice_pdf_url text 列,
 * 50KB 内的简单 PDF 够用,大发票/多页走 v2 切 OSS)。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  const db = getDb();

  const rows = await db
    .select({
      id: invoices.id,
      userId: invoices.userId,
      userEmail: users.email,
      planId: plans.id,
      planDisplayName: plans.displayName,
      periodStart: invoices.periodStart,
      periodEnd: invoices.periodEnd,
      subtotalCents: invoices.subtotalCents,
      overageCents: invoices.overageCents,
      totalCents: invoices.totalCents,
      currency: invoices.currency,
      status: invoices.status,
      issuedAt: invoices.issuedAt,
      paidAt: invoices.paidAt,
    })
    .from(invoices)
    .innerJoin(users, eq(users.id, invoices.userId))
    .innerJoin(subscriptions, eq(subscriptions.id, invoices.subscriptionId))
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(and(eq(invoices.id, id), eq(invoices.userId, auth.user.id)))
    .limit(1);
  const inv = rows[0];
  if (!inv) {
    return NextResponse.json({ error: "invoice 不存在或无权访问" }, { status: 404 });
  }

  try {
    const buf = await generateInvoicePdf({
      id: inv.id,
      userEmail: inv.userEmail,
      planId: inv.planId,
      planDisplayName: inv.planDisplayName,
      periodStart: inv.periodStart,
      periodEnd: inv.periodEnd,
      subtotalCents: inv.subtotalCents,
      overageCents: inv.overageCents,
      totalCents: inv.totalCents,
      currency: inv.currency,
      status: inv.status,
      issuedAt: inv.issuedAt,
      paidAt: inv.paidAt,
    });

    // base64 存到 invoice_pdf_url(简化:v1 不上 OSS,适合单页 PDF)
    const dataUrl = `data:application/pdf;base64,${buf.toString("base64")}`;
    await db
      .update(invoices)
      .set({ invoicePdfUrl: dataUrl, updatedAt: new Date() })
      .where(eq(invoices.id, id));

    return NextResponse.json({
      ok: true,
      invoiceId: id,
      sizeBytes: buf.length,
      // 直接返 PDF(让前端立刻能下载,无需再 GET 一次)
      pdfBase64: buf.toString("base64"),
    });
  } catch (err) {
    console.error("[billing/invoices/request-pdf]", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
