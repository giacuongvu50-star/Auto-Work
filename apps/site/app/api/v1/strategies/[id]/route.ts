import { withRequestTenant } from "@/lib/db/workspaceContext";
/** 单条策略路由(评审 §3 段"策略可改"):
 *  PATCH /strategies/:id — 覆盖式保存(用户改完保存,confirmedAt 保留)
 *  跨档案保护:同 PATCH /accounts/:id — 用 404 而不是 403,不向调用方泄露存在性。
 *  body 是完整 Strategy 对象(不是 partial):前端编辑时把整个对象传回来,服务端
 *  overwrite data jsonb + 顶层 indexed fields,跟 saveStrategy 写入的列保持一致。 */

import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { jsonError, readJson } from "@/lib/api/helpers";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { strategies } from "@/lib/db/tenantSchema";
import type { Channel, Goal30d, Strategy } from "@gravity/core";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** 编辑已存在策略(对应 updateStrategy)。
 *  data jsonb 整体覆盖;顶层 channelPriority / goals30d / cadence 同步更新;
 *  confirmedAt 不动(保留原"已确认"状态)。 */
export async function PATCH(req: Request, { params }: Params) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;
  const { id } = await params;

  const body = await readJson(req);
  if (!body) return jsonError("请求体须为 JSON");
  const s = body.strategy as Partial<Strategy> | undefined;
  if (!s || typeof s.id !== "string") return jsonError("策略数据不合法");

  return withRequestTenant(req, auth.user.id, async (db) => {
    const row = (
      await db
        .select()
        .from(strategies)
        .where(eq(strategies.id, id))
        .limit(1)
    )[0];
    if (!row) return jsonError("策略不存在", 404);

    const activeId = await activeProfileId(db);
    if (row.profileId !== activeId) return jsonError("策略不存在", 404);

    if (s.id !== id || (s.profileId !== undefined && s.profileId !== row.profileId) ||
        (s.kind !== undefined && s.kind !== row.kind)) return jsonError("不能更改策略标识、所属档案或类型");

    const patch: {
      kind: Strategy["kind"];
      channelPriority: Channel[];
      goals30d: Goal30d[];
      cadence: Strategy["cadence"];
      data: Record<string, unknown>;
    } = {
      kind: row.kind,
      channelPriority: (s.channelPriority ?? []) as Channel[],
      goals30d: (s.goals30d ?? []) as Goal30d[],
      cadence: s.cadence ?? [],
      data: { ...s, id: row.id, profileId: row.profileId, kind: row.kind, createdAt: row.createdAt, confirmedAt: row.confirmedAt ?? undefined },
    };

    // drizzle .update 默认不动未列字段 — confirmedAt 自动保留
    await db.update(strategies).set(patch).where(eq(strategies.id, id));
    return NextResponse.json({ ok: true });
  });
}
