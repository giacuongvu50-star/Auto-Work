import 'server-only';
import { requireAdminSession } from './session';
import { getPool } from '@/lib/db/client';
import { connectionStatus } from '@/lib/production/providers/client';
export async function getComfySnapshot(page = 1) {
  await requireAdminSession('/admin/production/workflows');
  const connection = await connectionStatus();
  const db = getPool();
  const count = (await db.query<{ count: number }>('SELECT count(*)::int AS count FROM public.production_jobs')).rows[0].count;
  const pages = Math.max(1,Math.ceil(count/6));
  const current = Number.isSafeInteger(page) ? Math.min(pages, Math.max(1,page)) : 1;
  // An explicit metadata projection: no payload, user ID, references, signed URLs or result content.
  const rows = (await db.query<{ id: string; kind: string; status: string; reviewStatus:string; errorCode:string|null; approved: boolean; createdAt: Date }>('SELECT id,kind,status,review_status AS "reviewStatus",error_code AS "errorCode",(approved_at IS NOT NULL) AS approved,created_at AS "createdAt" FROM public.production_jobs ORDER BY created_at DESC,id DESC LIMIT 6 OFFSET $1', [(current-1)*6])).rows;
  const worker = (await db.query("SELECT 1 FROM public.production_workers WHERE last_seen_at>now()-interval '20 seconds' LIMIT 1")).rows.length > 0;
  return { ...connection, worker, page: current, pages, total: count, jobs: rows.map(row => ({ id: row.id, kind: row.kind, status: row.status, reviewStatus:row.reviewStatus, errorCode:row.errorCode, approved: row.approved, createdAt: row.createdAt.toISOString() })) };
}
