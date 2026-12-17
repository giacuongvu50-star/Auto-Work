import { NextResponse } from "next/server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";
import { industryTemplates } from "@/lib/db/schema";

export const runtime = "nodejs";

/** 25-B §8.1:用户端拉可用模板列表(按 line 过滤)
 * Query: line='product' | 'personal' | 缺省(全部)
 */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const url = new URL(req.url);
  const line = url.searchParams.get("line");

  const db = getDb();
  const baseWhere = isNull(industryTemplates.disabledAt);
  const baseQuery = db
    .select({
      slug: industryTemplates.slug,
      displayName: industryTemplates.displayName,
      description: industryTemplates.description,
      line: industryTemplates.line,
      schemaVersion: industryTemplates.schemaVersion,
    })
    .from(industryTemplates);

  const rows = line
    ? await baseQuery
        .where(
          and(
            eq(industryTemplates.line, line as "product" | "personal" | "both"),
            baseWhere,
          ),
        )
    : await baseQuery.where(baseWhere);

  return NextResponse.json({ ok: true, count: rows.length, items: rows });
}
