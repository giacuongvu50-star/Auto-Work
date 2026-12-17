import { and, eq, inArray } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { parseTaskMutation, assertTaskManageable, replacementTask, TASK_BUSY_PUBLISH_STATES, type PlanTask } from '@gravity/core';
import { withRequestTenant } from '@/lib/db/workspaceContext';
import { activeProfileId } from '@/lib/db/activeProfile';
import { planTasks, publishJobs } from '@/lib/db/tenantSchema';
import { requireAuth } from '@/lib/api/requireAuth';
import { jsonError, readJson } from '@/lib/api/helpers';

export const runtime = 'nodejs';
/** 删除或确认换题：只变更该任务，素材、原稿与发布记录保留。 */
export async function POST(req: Request, { params }: { params: Promise<{ taskId: string }> }) {
  const auth = await requireAuth(req);
  if ('response' in auth) return auth.response;
  let input;
  try { input = parseTaskMutation(await readJson(req)); } catch (error) { return jsonError((error as Error).message); }
  if (input.taskId !== (await params).taskId) return jsonError('任务编号不一致');
  return withRequestTenant(req, auth.user.id, async db => {
    if (await activeProfileId(db) !== input.profileId) return jsonError('工作空间已切换，请重新打开任务', 409);
    try {
      return await db.transaction(async tx => {
        const scope = and(eq(planTasks.id, input.taskId), eq(planTasks.profileId, input.profileId));
        const [row] = await tx.select().from(planTasks).where(scope).limit(1).for('update');
        if (!row) return jsonError('任务不存在，请刷新列表', 404);
        const [job] = await tx.select({ id: publishJobs.id }).from(publishJobs).where(and(eq(publishJobs.taskId, row.id), eq(publishJobs.profileId, input.profileId), inArray(publishJobs.status, TASK_BUSY_PUBLISH_STATES))).limit(1);
        const task = { ...row, angle: row.angle ?? undefined, contentId: row.contentId ?? undefined } as PlanTask;
        assertTaskManageable(task, input, !!job);
        if (input.replacement) await tx.insert(planTasks).values(replacementTask(task, input) as typeof planTasks.$inferInsert);
        await tx.delete(planTasks).where(scope);
        return NextResponse.json(input.replacement ? { taskId: input.replacement.id } : {});
      });
    } catch (error) { return jsonError(error instanceof Error ? error.message : '任务操作失败', 409); }
  });
}
