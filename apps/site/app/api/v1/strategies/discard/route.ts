import { withRequestTenant } from "@/lib/db/workspaceContext";
import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/api/requireAuth";
import { activeProfileId } from "@/lib/db/activeProfile";
import { strategies } from "@/lib/db/tenantSchema";

export const runtime = "nodejs";

/** 丢弃当前档案的未确认策略草稿(对应 discardUnconfirmedStrategy) */
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ("response" in auth) return auth.response;

  return withRequestTenant(req, auth.user.id, async (db) => {
    const profileId = await activeProfileId(db);
    if (!profileId) return NextResponse.json({ ok: true });
    await db
      .delete(strategies)
      .where(and(eq(strategies.profileId, profileId), isNull(strategies.confirmedAt)));
    return NextResponse.json({ ok: true });
  });
}
