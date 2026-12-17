import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";
import { industryTemplates } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 25-B §8.1:用户端拉单模板详情(诊断问题 / 关键词 / 内容公式 / 合规红线全 payload) */
export async function GET(req: Request, ctx: { params: Promise<{ slug: string }> }) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { slug } = await ctx.params;
  const db = getDb();
  const rows = await db
    .select()
    .from(industryTemplates)
    .where(and(eq(industryTemplates.slug, slug), isNull(industryTemplates.disabledAt)))
    .limit(1);
  const tpl = rows[0];
  if (!tpl) {
    return NextResponse.json({ error: "模板不存在或已禁用" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, template: tpl });
}
