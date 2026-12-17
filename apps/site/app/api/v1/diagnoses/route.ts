import { withRequestTenant } from "@/lib/db/workspaceContext";
import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { diagnoses } from "@/lib/db/tenantSchema";
import type { Diagnosis } from "@gravity/core";

export const runtime = "nodejs";

/** 某档案的最新诊断(对应 getLatestDiagnosis) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const profileId = new URL(req.url).searchParams.get("profileId");
  if (!profileId) return jsonError("缺少 profileId");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const row = (
      await db
        .select()
        .from(diagnoses)
        .where(eq(diagnoses.profileId, profileId))
        .orderBy(desc(diagnoses.createdAt))
        .limit(1)
    )[0];
    return NextResponse.json({ diagnosis: row ?? null });
  });
}

/** 保存诊断(对应 saveDiagnosis;主键冲突忽略,保证迁移重放幂等) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const d = body.diagnosis as Partial<Diagnosis> | undefined;
  if (!d || typeof d.id !== "string" || typeof d.profileId !== "string") return jsonError("诊断数据不合法");
  const diagnosisRow = {
    id: d.id,
    profileId: d.profileId,
    line: d.line ?? "product",
    readiness: d.readiness ?? "unknown",
    summary: d.summary ?? "",
    issues: d.issues ?? [],
    trackRecommendations: d.trackRecommendations ?? null,
    createdAt: d.createdAt ?? Date.now(),
  } as {
    id: string;
    profileId: string;
    line: Diagnosis["line"];
    readiness: Diagnosis["readiness"];
    summary: string;
    issues: Diagnosis["issues"];
    trackRecommendations: Diagnosis["trackRecommendations"] | null;
    createdAt: number;
  };

  return withRequestTenant(req, auth.user.id, async (db) => {
    await db.insert(diagnoses).values(diagnosisRow).onConflictDoNothing();
    return NextResponse.json({ ok: true });
  });
}
