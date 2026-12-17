import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { NextResponse } from "next/server";
import { assertCanCreate, entitlementErrorResponse, lockCreationQuota } from "@/lib/billing/entitlements";
import { eq } from "drizzle-orm";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import {
  assets,
  chatMessages,
  chatSessions,
  contents,
  diagnoses,
  metricEntries,
  plans,
  planTasks,
  profiles,
  publishRecords,
  strategies,
  tenantKv,
  weeklyReviews,
} from "@/lib/db/tenantSchema";
import type {
  Asset,
  ChatMessage,
  ChatSession,
  Diagnosis,
  GeneratedContent,
  MetricEntry,
  Plan,
  PlanTask,
  Profile,
  PublishRecord,
  ReviewDecision,
  Strategy,
  WeeklyReview,
} from "@gravity/core";

export const runtime = "nodejs";

/**
 * 【过渡期接口】旧客户端存量数据一次性搬迁(技术方案 §3.9 实施顺序 ④,方案 A)。
 * 客户端把本地 SQLite 全量数据以原始 ID 上传,本接口按主键 upsert,可安全重放;
 * 上线稳定后本接口随客户端迁移代码一并移除。
 */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");

  const bundle = body as {
    /** 归属声明(审查 #26):与发起迁移的客户端本机 data_owner 一致 */
    ownerId?: string;
    profiles?: Profile[];
    diagnoses?: Diagnosis[];
    strategies?: Strategy[];
    plans?: Plan[];
    tasks?: PlanTask[];
    contents?: GeneratedContent[];
    assets?: Asset[];
    publishes?: PublishRecord[];
    metrics?: MetricEntry[];
    reviews?: WeeklyReview[];
    chatSessions?: ChatSession[];
    chatMessages?: ChatMessage[];
    kv?: Record<string, string>;
  };

  // 归属校验:防止恶意客户端把不属于本账号的数据上传到自己的租户。
  // client 侧 runMigrationIfNeeded 已经做过 owner claim,但服务端的二次校验是
  // defense-in-depth —— 客户端可以被改,服务端不能。
  if (typeof bundle.ownerId !== "string" || bundle.ownerId.length === 0) {
    return jsonError("缺少 ownerId;请升级客户端后重试");
  }
  if (bundle.ownerId !== auth.user.id) {
    return jsonError("bundle.ownerId 与当前账号不匹配;拒绝导入");
  }

  if (typeof bundle.kv?.active_profile_id !== "string" || !bundle.kv.active_profile_id) {
    return jsonError("缺少活跃档案，无法导入", 400);
  }

  return withRequestTenant(req, auth.user.id, async (db) => {
    const counts: Record<string, number> = {};
    const denied = await db.transaction(async (tx) => {
      await lockCreationQuota(tx, auth.user.id, "maxProfiles");
      // 拒绝空 profileId 兜底:缺活跃档案 = 客户端从未建档,不能把数据塞进一个不存在的档案
      // 空串既不匹配任何档案,又不是 NULL,所有 list 看不见、DELETE /profiles/[id] 永远清不掉(RED #2)
      const profileId = bundle.kv?.active_profile_id ?? "";
      if (!profileId) {
        throw new Error("IMPORT_NO_ACTIVE_PROFILE");
      }
      // 目标档案必须真实存在:过期的 active_profile_id(指向已删档案 / 不在 bundle.profiles 里)
      // 同样会导致数据孤儿(ORANGE #6):每行带不可达的 profile_id,所有 list 端点看不见,
      // DELETE /profiles/[id] 永远清不掉。在 profiles 循环插入完后做一次存在性校验。
      for (const p of bundle.profiles ?? []) {
        if (!p?.id) continue;
        const [existing] = await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, p.id)).limit(1);
        if (!existing) await assertCanCreate({ userId: auth.user.id, db: tx, field: "maxProfiles" });
        await tx
          .insert(profiles)
          .values({
            id: p.id,
            kind: p.kind,
            data: p as unknown as Record<string, unknown>,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
          })
          .onConflictDoNothing();
        counts.profiles = (counts.profiles ?? 0) + 1;
      }
      // 校验 active_profile_id 在导入后真实落库
      const target = (
        await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, profileId)).limit(1)
      )[0];
      if (!target) {
        throw new Error("IMPORT_ACTIVE_PROFILE_NOT_FOUND");
      }
      for (const d of bundle.diagnoses ?? []) {
        if (!d?.id) continue;
        await tx
          .insert(diagnoses)
          .values({
            id: d.id,
            profileId: d.profileId,
            line: d.line,
            readiness: d.readiness,
            summary: d.summary,
            issues: d.issues,
            trackRecommendations: d.trackRecommendations ?? null,
            createdAt: d.createdAt,
          })
          .onConflictDoNothing();
        counts.diagnoses = (counts.diagnoses ?? 0) + 1;
      }
      for (const s of bundle.strategies ?? []) {
        if (!s?.id) continue;
        await tx
          .insert(strategies)
          .values({
            id: s.id,
            profileId: s.profileId,
            kind: s.kind,
            channelPriority: s.channelPriority,
            goals30d: s.goals30d,
            cadence: s.cadence,
            data: s as unknown as Record<string, unknown>,
            confirmedAt: s.confirmedAt ?? null,
            createdAt: s.createdAt,
          })
          .onConflictDoNothing();
        counts.strategies = (counts.strategies ?? 0) + 1;
      }
      for (const pl of bundle.plans ?? []) {
        if (!pl?.id) continue;
        await tx
          .insert(plans)
          .values({
            id: pl.id,
            strategyId: pl.strategyId,
            profileId,
            startDate: pl.startDate,
            days: pl.days,
            rationale: pl.rationale ?? null,
            createdAt: pl.createdAt,
          })
          .onConflictDoNothing();
        counts.plans = (counts.plans ?? 0) + 1;
      }
      for (const t of bundle.tasks ?? []) {
        if (!t?.id) continue;
        await tx
          .insert(planTasks)
          .values({
            id: t.id,
            planId: t.planId,
            profileId,
            date: t.date,
            channel: t.channel,
            format: t.format,
            topic: t.topic,
            angle: t.angle ?? null,
            goal: t.goal,
            status: t.status,
            contentId: t.contentId ?? null,
          })
          .onConflictDoNothing();
        counts.tasks = (counts.tasks ?? 0) + 1;
      }
      for (const c of bundle.contents ?? []) {
        if (!c?.id) continue;
        await tx
          .insert(contents)
          .values({
            id: c.id,
            taskId: c.taskId ?? null,
            profileId,
            channel: c.channel,
            format: c.format,
            variants: c.variants,
            usedAssetIds: c.usedAssetIds,
            compliance: c.compliance ?? null,
            createdAt: c.createdAt,
          })
          .onConflictDoNothing();
        counts.contents = (counts.contents ?? 0) + 1;
      }
      for (const a of bundle.assets ?? []) {
        if (!a?.id) continue;
        await tx
          .insert(assets)
          .values({
            id: a.id,
            kind: a.kind,
            type: a.type,
            title: a.title,
            body: a.body ?? null,
            filePath: a.filePath ?? null,
            channel: a.channel ?? null,
            tags: a.tags,
            taskId: a.taskId ?? null,
            // null = 共享素材,须原样保留;仅 undefined(旧版 bundle 无此字段)才归当前 active profile
            profileId: a.profileId === undefined ? profileId : a.profileId,
            // 软删标记必须带上,否则回收站里的素材迁移后在云端全部复活(issue #85)
            deletedAt: a.deletedAt ?? null,
            createdAt: a.createdAt,
          })
          .onConflictDoNothing();
        counts.assets = (counts.assets ?? 0) + 1;
      }
      for (const r of bundle.publishes ?? []) {
        if (!r?.id) continue;
        await tx
          .insert(publishRecords)
          .values({
            id: r.id,
            taskId: r.taskId,
            profileId,
            channel: r.channel,
            url: r.url,
            utmCampaign: r.utmCampaign ?? null,
            variantId: r.variantId ?? null,
            publishedAt: r.publishedAt,
          })
          .onConflictDoNothing();
        counts.publishes = (counts.publishes ?? 0) + 1;
      }
      for (const m of bundle.metrics ?? []) {
        if (!m?.id) continue;
        await tx
          .insert(metricEntries)
          .values({
            id: m.id,
            publishRecordId: m.publishRecordId,
            profileId,
            capturedAt: m.capturedAt,
            data: m,
          })
          .onConflictDoNothing();
        counts.metrics = (counts.metrics ?? 0) + 1;
      }
      for (const r of bundle.reviews ?? []) {
        if (!r?.id) continue;
        await tx
          .insert(weeklyReviews)
          .values({
            id: r.id,
            profileId,
            weekStart: r.weekStart,
            summary: r.summary,
            findings: r.findings,
            decisions: r.decisions as ReviewDecision[],
            nextWeekFocus: r.nextWeekFocus,
            createdAt: r.createdAt,
          })
          .onConflictDoNothing();
        counts.reviews = (counts.reviews ?? 0) + 1;
      }
      for (const s of bundle.chatSessions ?? []) {
        if (!s?.id) continue;
        await tx
          .insert(chatSessions)
          .values({
            id: s.id,
            // 旧 bundle 可能没 profileId;缺则保留 null(孤儿,由 profiles POST 收养)
            profileId,
            title: s.title,
            createdAt: s.createdAt,
          })
          .onConflictDoNothing();
        counts.chatSessions = (counts.chatSessions ?? 0) + 1;
      }
      for (const m of bundle.chatMessages ?? []) {
        if (!m?.id) continue;
        await tx
          .insert(chatMessages)
          .values({
            id: m.id,
            sessionId: m.sessionId,
            role: m.role,
            content: m.content,
            toolName: m.toolName ?? null,
            createdAt: m.createdAt,
          })
          .onConflictDoNothing();
        counts.chatMessages = (counts.chatMessages ?? 0) + 1;
      }
      for (const [key, value] of Object.entries(bundle.kv ?? {})) {
        if (typeof value !== "string") continue;
        await tx
          .insert(tenantKv)
          .values({ key: workspaceKey(key), value })
          .onConflictDoUpdate({ target: tenantKv.key, set: { value } });
        counts.kv = (counts.kv ?? 0) + 1;
      }
    }).catch((error: unknown) => {
      const response = entitlementErrorResponse(error);
      if (response) return response;
      throw error;
    });
    if (denied) return denied;
    return NextResponse.json({ ok: true, counts });
  });
}
