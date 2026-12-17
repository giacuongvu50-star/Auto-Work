import { withRequestTenant } from "@/lib/db/workspaceContext";
import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { weeklyReviews } from "@/lib/db/tenantSchema";
import type { ReviewDecision, WeeklyReview } from "@gravity/core";

export const runtime = "nodejs";

/** 周复盘列表(对应 listWeeklyReviews,按活跃档案隔离) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ reviews: [] });
    const reviews = await db
      .select()
      .from(weeklyReviews)
      .where(eq(weeklyReviews.profileId, profileId))
      .orderBy(desc(weeklyReviews.createdAt));
    return NextResponse.json({ reviews });
  });
}

/** 保存周复盘(对应 saveWeeklyReview,幂等) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const r = body.review as Partial<WeeklyReview> | undefined;
  if (!r || typeof r.id !== "string") return jsonError("复盘数据不合法");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return jsonError("没有活跃档案");
    const reviewRow: {
      id: string;
      profileId: string;
      weekStart: string;
      summary: string;
      findings: string[];
      decisions: ReviewDecision[];
      nextWeekFocus: string;
      createdAt: number;
    } = {
      id: r.id as string,
      profileId,
      weekStart: r.weekStart ?? "",
      summary: r.summary ?? "",
      findings: r.findings ?? [],
      decisions: (r.decisions ?? []) as ReviewDecision[],
      nextWeekFocus: r.nextWeekFocus ?? "",
      createdAt: r.createdAt ?? Date.now(),
    };
    await db.insert(weeklyReviews).values(reviewRow).onConflictDoNothing();
    return NextResponse.json({ ok: true });
  });
}
