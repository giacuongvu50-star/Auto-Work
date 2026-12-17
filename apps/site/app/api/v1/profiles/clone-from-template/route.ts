import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { requireAuth } from "@/lib/api/requireAuth";
import { getDb } from "@/lib/db/client";
import { industryTemplates } from "@/lib/db/schema";
import { profiles } from "@/lib/db/tenantSchema";
import { guardCreate, withCreationQuota } from "@/lib/billing/entitlements";
import { withTenant } from "@/lib/db/tenantDb";
import { genId } from "@gravity/core";

export const runtime = "nodejs";

/** 25-B §8.1 + §9.5:从模板克隆档案
 * Body: { templateSlug, profileName, line, profileOverrides? }
 * 流程:
 * 1. 读 template.payload
 * 2. 在租户 schema 内 insert profiles(profileName, line, kind='product'|'personal', notes=诊断问题答案)
 * 3. 写 tenant_kv.active_profile_id(沿 §3.12 既有指针,作为新建档案的活跃档案)
 * 4. 返回新 profile
 *
 * 简化:v1 不写 industry_templates.dogfoodedBy / 不预填诊断问题(用户填了再走 onboarding 补)
 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const user = auth.user;

  let body: {
    templateSlug?: string;
    profileName?: string;
    line?: "product" | "personal";
    profileOverrides?: Record<string, string>;
  };
  try {
    body = (await req.json()) as typeof body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "请求体须为 JSON 对象" }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: "请求体须为 JSON" }, { status: 400 });
  }
  if (typeof body.templateSlug !== "string" || !body.templateSlug.trim() || typeof body.profileName !== "string" || !body.profileName.trim() || !body.line) {
    return NextResponse.json(
      { error: "templateSlug / profileName / line 必填" },
      { status: 400 },
    );
  }
  if (!["product", "personal"].includes(body.line)) {
    return NextResponse.json({ error: "line 必须是 product / personal" }, { status: 400 });
  }

  const db = getDb();
  const tplRows = await db
    .select()
    .from(industryTemplates)
    .where(and(eq(industryTemplates.slug, body.templateSlug), isNull(industryTemplates.disabledAt)))
    .limit(1);
  const tpl = tplRows[0];
  if (!tpl) {
    return NextResponse.json({ error: "模板不存在或已禁用" }, { status: 404 });
  }

  // 创建 profile + 写 active pointer
  const profileId = genId("prof");
  const newProfile = {
    id: profileId,
    kind: body.line as "product" | "personal",
    data: {
      name: body.profileName,
      line: body.line,
      templateSlug: body.templateSlug,
      templateVersion: tpl.schemaVersion,
      diagnosisAnswers: body.profileOverrides ?? {},
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  // tenant schema 内 insert(用户 auth.user.id 即 tenant schema name)
  const denied = await withTenant(user.id, db => withCreationQuota(db, user.id, "maxProfiles", async (tx) => {
    const d = await guardCreate({ userId: user.id, db: tx, field: "maxProfiles" });
    if (d) return d;
    await tx.insert(profiles).values(newProfile);
    // tenant_kv.active_profile_id 写入留作 TODO:§3.12 既有切档案逻辑在 0 档案场景会自动选新档案
    return null;
  }));
  if (denied) return denied;

  return NextResponse.json({
    ok: true,
    profile: {
      id: newProfile.id,
      name: body.profileName,
      line: newProfile.data.line,
      kind: newProfile.kind,
      templateSlug: newProfile.data.templateSlug,
    },
    templateApplied: {
      slug: tpl.slug,
      schemaVersion: tpl.schemaVersion,
    },
  });
}
