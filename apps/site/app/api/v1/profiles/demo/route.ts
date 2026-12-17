import { withRequestTenant } from "@/lib/db/workspaceContext";
import { NextResponse } from 'next/server';
import { eq, sql } from 'drizzle-orm';
import { shanhaiDemoRows, SHANHAI_DEMO_ID } from '@gravity/core';
import { requireAuth } from '@/lib/api/requireAuth';
import { guardCreate, lockCreationQuota } from '@/lib/billing/entitlements';
import { withTenant } from '@/lib/db/tenantDb';
import { profiles, strategies, plans, planTasks, contents } from '@/lib/db/tenantSchema';
export const runtime = 'nodejs';
export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if ('response' in auth) return auth.response;
  return withRequestTenant(req, auth.user.id, db => db.transaction(async tx => {
    await lockCreationQuota(tx, auth.user.id, "maxProfiles");
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${auth.user.id + ':shanhai-demo'}))`);
    const existing = await tx.select().from(profiles).where(eq(profiles.id, SHANHAI_DEMO_ID)).limit(1);
    if (existing.length) return NextResponse.json({profileId:SHANHAI_DEMO_ID});
    const denied = await guardCreate({userId:auth.user.id,db:tx,field:'maxProfiles'});
    if (denied) return denied;
    const rows = shanhaiDemoRows();
    await tx.insert(profiles).values(rows.profile);
    await tx.insert(strategies).values(rows.strategy);
    await tx.insert(plans).values(rows.plan);
    await tx.insert(planTasks).values(rows.tasks);
    await tx.insert(contents).values(rows.contents);
    return NextResponse.json({profileId:SHANHAI_DEMO_ID});
  }));
}
