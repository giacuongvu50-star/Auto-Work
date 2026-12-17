import { activeProfileId } from "@/lib/db/activeProfile";
import { workspaceKey, withRequestTenant } from "@/lib/db/workspaceContext";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import {
  chatMessages,
  chatSessions,
  diagnoses,
  plans,
  planTasks,
  profiles,
  strategies,
  tenantKv,
} from "@/lib/db/tenantSchema";
import { keepKnownChannelTasks, pruneStrategyChannels } from "@/lib/strategyShape";
import type { Line, Strategy } from "@gravity/core";

export const runtime = "nodejs";

/** 工作台聚合状态:一屏一次拿全量(对应客户端 workbench:state) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  // UI 摘要不需要聊天/计划；提示词快照需要计划但不需要重复拉聊天原文。
  // 不传 view 的旧客户端继续获得完整结构。
  const view = new URL(req.url).searchParams.get("view");
  const includeChat = view !== "summary" && view !== "snapshot";

  return withRequestTenant(req, auth.user.id, async (db) => {
    const kvRows = await db.select().from(tenantKv).where(inArray(tenantKv.key, ["active_profile_id", "active_session_id", "active_line", "last_page_text"].map(workspaceKey)));
    const kv = Object.fromEntries(kvRows.map((r) => [r.key, r.value]));

    const profileId = await activeProfileId(db);
    const profile = profileId
      ? (await db.select().from(profiles).where(eq(profiles.id, profileId)).limit(1))[0]
      : undefined;

    const diagnosis = profile
      ? (
          await db
            .select()
            .from(diagnoses)
            .where(eq(diagnoses.profileId, profile.id))
            .orderBy(desc(diagnoses.createdAt))
            .limit(1)
        )[0]
      : undefined;

    const strategy = profile
      ? (
          await db
            .select()
            .from(strategies)
            .where(eq(strategies.profileId, profile.id))
            .orderBy(desc(strategies.createdAt))
            .limit(1)
        )[0]
      : undefined;

    const candidateSessionId = includeChat ? kv[workspaceKey("active_session_id")] : undefined;
    const candidateSession = candidateSessionId ? (await db.select().from(chatSessions).where(eq(chatSessions.id, candidateSessionId)).limit(1))[0] : undefined;
    const sessionId = candidateSession?.profileId === profileId ? candidateSessionId : undefined;
    const messages = sessionId
      ? await db
          .select()
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, sessionId))
          .orderBy(asc(chatMessages.createdAt))
      : [];
    const session = sessionId ? candidateSession : undefined;

    const activePlan = await (async () => {
      if (!strategy || view === "summary") return null;
      const plan = (
        await db.select().from(plans).where(eq(plans.strategyId, strategy.id)).orderBy(desc(plans.createdAt)).limit(1)
      )[0];
      if (!plan) return null;
      const tasks = await db.select().from(planTasks).where(eq(planTasks.planId, plan.id)).orderBy(asc(planTasks.date));
      return { plan, tasks: keepKnownChannelTasks(tasks) };
    })();

    return NextResponse.json({
      line: (kv[workspaceKey("active_line")] as Line | undefined) ?? null,
      profile: profile ? { ...(profile.data as object), id: profile.id, kind: profile.kind } : null,
      diagnosis: diagnosis ?? null,
      strategy: strategy
        ? pruneStrategyChannels({
            ...(strategy.data as object),
            id: strategy.id,
            profileId: strategy.profileId,
            kind: strategy.kind,
            channelPriority: strategy.channelPriority,
            goals30d: strategy.goals30d,
            cadence: strategy.cadence,
            confirmedAt: strategy.confirmedAt ?? undefined,
            createdAt: strategy.createdAt,
          } as Strategy)
        : null,
      activeSessionId: sessionId ?? null,
      session,
      messages,
      activePlan,
      lastPageText: includeChat ? kv[workspaceKey("last_page_text")] ?? null : null,
    });
  });
}
