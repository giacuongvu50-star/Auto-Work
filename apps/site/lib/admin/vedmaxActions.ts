'use server';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { SESSION_COOKIE } from '@/lib/adminAuth';
import { getConsoleSession } from './consoleSessions';
import { audited, consoleActor } from './audit';
import { getPool } from '@/lib/db/client';
import { parseWorkflow, type Workflow } from '../../../../packages/core/src/admin/vedmaxWorkflow';

const path = '/admin/production/workflows';
export async function publishWorkflow(previous: number, draft: Workflow) {
  const session = await getConsoleSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) return 'signed_out' as const;
  if (!session.recent) return 'reauth' as const;
  if (!Number.isSafeInteger(previous) || previous < 0) throw Error('无效的版本');
  const graph = parseWorkflow(draft);
  const revision = previous + 1;
  const saved = await audited(consoleActor(), 'vedmax.workflow.publish', String(revision), async () => {
    const result = await getPool().query(
      'INSERT INTO public.vedmax_workflow_versions(revision, definition) SELECT $1,$2::jsonb WHERE (SELECT coalesce(max(revision),0) FROM public.vedmax_workflow_versions)=$3 ON CONFLICT DO NOTHING',
      [revision, JSON.stringify(graph), previous]);
    return result.rowCount === 1;
  });
  if (saved) revalidatePath(path);
  return saved;
}
