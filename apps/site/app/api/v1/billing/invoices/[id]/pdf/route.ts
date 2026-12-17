import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";
import { invoices } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 24-A §7.1:用户下载发票 PDF(从 invoice_pdf_url 拿缓存,无则提示先生成) */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  const db = getDb();
  const rows = await db
    .select({ id: invoices.id, userId: invoices.userId, pdfUrl: invoices.invoicePdfUrl })
    .from(invoices)
    .where(and(eq(invoices.id, id), eq(invoices.userId, auth.user.id)))
    .limit(1);
  const inv = rows[0];
  if (!inv) {
    return NextResponse.json({ error: "invoice 不存在或无权访问" }, { status: 404 });
  }
  if (!inv.pdfUrl || !inv.pdfUrl.startsWith("data:application/pdf;base64,")) {
    return NextResponse.json(
      { error: "PDF 未生成,请先 POST /api/v1/billing/invoices/:id/request-pdf" },
      { status: 404 },
    );
  }
  const base64 = inv.pdfUrl.slice("data:application/pdf;base64,".length);
  const buf = Buffer.from(base64, "base64");
  return new Response(buf, {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${inv.id}.pdf"`,
    },
  });
}
