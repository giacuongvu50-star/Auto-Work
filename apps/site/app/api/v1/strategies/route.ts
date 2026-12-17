import { withRequestTenant } from "@/lib/db/workspaceContext";
import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { strategies } from "@/lib/db/tenantSchema";
import { pruneStrategyChannels } from "@/lib/strategyShape";
import type { Channel, Goal30d, Strategy } from "@gravity/core";

export const runtime = "nodejs";

/** 某档案的最新策略(对应 getLatestStrategy) */
export async function GET(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const profileId = new URL(req.url).searchParams.get("profileId");
  if (!profileId) return jsonError("缺少 profileId");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const row = (
      await db
        .select()
        .from(strategies)
        .where(eq(strategies.profileId, profileId))
        .orderBy(desc(strategies.createdAt))
        .limit(1)
    )[0];
    // 解包 data jsonb,与 /workbench/state 的 strategy 结构一致(审查 #30)
    const strategy = row
      ? pruneStrategyChannels({
          ...(row.data as unknown as Strategy),
          id: row.id,
          profileId: row.profileId,
          kind: row.kind,
          channelPriority: row.channelPriority,
          goals30d: row.goals30d,
          cadence: row.cadence,
          confirmedAt: row.confirmedAt ?? undefined,
          createdAt: row.createdAt,
        })
      : null;
    return NextResponse.json({ strategy });
  });
}

/** 保存策略(对应 saveStrategy;主键冲突忽略,幂等) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const s = body.strategy as Partial<Strategy> | undefined;
  if (!s || typeof s.id !== "string" || typeof s.profileId !== "string") return jsonError("策略数据不合法");
  if (s.kind !== undefined && s.kind !== "product" && s.kind !== "personal") return jsonError("策略类型不合法");
  const strategyRow: {
    id: string;
    profileId: string;
    kind: Strategy["kind"];
    channelPriority: Channel[];
    goals30d: Goal30d[];
    cadence: Strategy["cadence"];
    data: Record<string, unknown>;
    confirmedAt: number | null;
    createdAt: number;
  } = {
    id: s.id,
    profileId: s.profileId,
    kind: s.kind ?? "product",
    channelPriority: (s.channelPriority ?? []) as Channel[],
    goals30d: (s.goals30d ?? []) as Goal30d[],
    cadence: s.cadence ?? [],
    data: s as unknown as Record<string, unknown>,
    confirmedAt: s.confirmedAt ?? null,
    createdAt: s.createdAt ?? Date.now(),
  };

  return withRequestTenant(req, auth.user.id, async (db) => {
    await db.insert(strategies).values(strategyRow).onConflictDoNothing();
    return NextResponse.json({ ok: true });
  });
}
