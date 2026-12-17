import { eq } from 'drizzle-orm';
import { shanhaiDemoRows, SHANHAI_DEMO_ID } from '@gravity/core';
import { profiles, strategies, plans, planTasks, contents } from '@gravity/core/db';
import { apiMode, apiV1 } from '../../apiClient';
import { getDb } from '../../storage';

export async function createDemoWorkspace(): Promise<{ profileId: string }> {
  if (apiMode()) return apiV1.createDemoWorkspace();
  const db = getDb();
  // An existing or archived demo is never overwritten or silently resurrected.
  if (db.select().from(profiles).where(eq(profiles.id, SHANHAI_DEMO_ID)).get()) return { profileId: SHANHAI_DEMO_ID };
  const rows = shanhaiDemoRows();
  db.transaction(tx => {
    tx.insert(profiles).values(rows.profile).run();
    tx.insert(strategies).values(rows.strategy).run();
    tx.insert(plans).values(rows.plan).run();
    tx.insert(planTasks).values(rows.tasks).run();
    tx.insert(contents).values(rows.contents).run();
  });
  // Deliberately leave active_profile_id, sessions, accounts and schedules untouched.
  return { profileId: SHANHAI_DEMO_ID };
}
