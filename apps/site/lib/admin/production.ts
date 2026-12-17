import 'server-only';
import { getPool } from '@/lib/db/client';
import { requireAdminSession } from '@/lib/admin/session';
import {
  AI_MEDIA_FAULT_LABELS,
  mediaLabels,
  PRODUCTION_PAGE_SIZE,
  safeProductionRequest,
  type ProductionFilter,
  type ProductionHealthSummary,
  type ProductionKind,
  type ProductionSnapshot,
} from './productionTypes';

/** Query only public operational metadata, never tenant creative data or credentials. */
export async function getProductionSnapshot(filter: ProductionFilter): Promise<ProductionSnapshot> {
  await requireAdminSession('/admin/production');
  const client = await getPool().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const values: string[] = [], conditions: string[] = [];
    if (filter.kind) { values.push(filter.kind); conditions.push(`r.kind=$${values.length}`); }
    if (filter.status) { values.push(filter.status); conditions.push(`r.status=$${values.length}`); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = Number((await client.query(`SELECT count(*)::int AS total FROM public.ai_media_requests r ${where}`, values)).rows[0].total);
    const pages = Math.max(1, Math.ceil(total / PRODUCTION_PAGE_SIZE)), page = Math.min(filter.page, pages);
    const rows = (await client.query(`
      SELECT r.id, r.kind, r.status, r.created_at AS "createdAt", u.phase
      FROM public.ai_media_requests r
      LEFT JOIN public.video_usage_units u ON u.user_id=r.user_id AND u.unit_key=r.video_unit_key
      ${where} ORDER BY r.created_at DESC, r.id DESC
      LIMIT ${PRODUCTION_PAGE_SIZE} OFFSET $${values.length + 1}`, [...values, (page - 1) * PRODUCTION_PAGE_SIZE])).rows;
    const counts = (await client.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE status IN ('reserved','submitted'))::int AS pending,
      count(*) FILTER (WHERE status IN ('ready','completed'))::int AS returned,
      count(*) FILTER (WHERE status='rejected')::int AS rejected FROM public.ai_media_requests`)).rows[0];
    // Count settlement units, NOT requests or shots; each unit has a unique (user_id, unit_key).
    const usage = (await client.query(`SELECT
      count(*) FILTER (WHERE phase='trial')::int AS trial,
      count(*) FILTER (WHERE phase='final')::int AS final,
      count(*) FILTER (WHERE phase='standalone')::int AS standalone
      FROM public.video_usage_units WHERE completed_at >=
      (date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai')`)).rows[0];
    await client.query('COMMIT');
    return { items: rows.map(safeProductionRequest), total, pages, page,
      counts: { total: Number(counts.total), pending: Number(counts.pending), returned: Number(counts.returned), rejected: Number(counts.rejected) },
      usage: { trial: Number(usage.trial), final: Number(usage.final), standalone: Number(usage.standalone) }, fetchedAt: new Date().toISOString() };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

/**
 * 聚合近 24 小时按服务类型的请求健康度与脱敏后的平台 AI 故障归因（仅运维元数据，不含用户内容）。
 */
export async function getProductionHealthSummary(windowHours = 24): Promise<ProductionHealthSummary> {
  await requireAdminSession('/admin/production');
  const hours = Math.max(1, Math.min(168, Math.floor(windowHours)));
  const client = await getPool().connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const kindRows = (
      await client.query(
        `SELECT kind,
          count(*)::int AS total,
          count(*) FILTER (WHERE status IN ('ready','completed'))::int AS returned,
          count(*) FILTER (WHERE status='rejected')::int AS rejected,
          count(*) FILTER (WHERE status IN ('reserved','submitted'))::int AS pending
         FROM public.ai_media_requests
         WHERE created_at >= now() - ($1::int * interval '1 hour')
         GROUP BY kind
         ORDER BY total DESC, kind ASC`,
        [hours],
      )
    ).rows;
    const faultRows = (
      await client.query(
        `SELECT kind, sum(count)::int AS total, max(last_seen_at) AS last_seen_at
         FROM public.ops_events
         WHERE kind LIKE 'ai_media_%'
           AND last_seen_at >= now() - ($1::int * interval '1 hour')
         GROUP BY kind
         ORDER BY total DESC, last_seen_at DESC
         LIMIT 10`,
        [hours],
      )
    ).rows;
    await client.query('COMMIT');
    return {
      windowHours: hours,
      byKind: kindRows.map((row) => ({
        kind: Object.prototype.hasOwnProperty.call(mediaLabels, String(row.kind)) ? (String(row.kind) as ProductionKind) : 'unknown',
        total: Number(row.total) || 0,
        returned: Number(row.returned) || 0,
        rejected: Number(row.rejected) || 0,
        pending: Number(row.pending) || 0,
      })),
      recentFaults: faultRows.map((row) => {
        const k = String(row.kind);
        const dt = row.last_seen_at instanceof Date ? row.last_seen_at : new Date(String(row.last_seen_at ?? ''));
        return {
          kind: k,
          label: AI_MEDIA_FAULT_LABELS[k] ?? `媒体服务异常（${k.replace(/^ai_media_/, '')}）`,
          count: Number(row.total) || 0,
          lastSeenAt: Number.isFinite(dt.getTime()) ? dt.toISOString() : null,
        };
      }),
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
