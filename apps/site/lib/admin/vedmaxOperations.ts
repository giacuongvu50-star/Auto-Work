import 'server-only';
import { getPool } from '@/lib/db/client';
import { initial, parseWorkflow } from '../../../../packages/core/src/admin/vedmaxWorkflow';

export async function readWorkflow(selector: {revision?:number; at?:number} = {}) {
  if (selector.revision === 0) return {revision:0,graph:initial};
  const condition = selector.revision !== undefined ? 'WHERE revision = $1' :
    selector.at !== undefined ? 'WHERE published_at <= to_timestamp($1::double precision / 1000)' : '';
  const value = selector.revision ?? selector.at;
  const {rows} = await getPool().query(
    `SELECT revision, definition FROM public.vedmax_workflow_versions ${condition} ORDER BY revision DESC LIMIT 1`,
    value === undefined ? [] : [value],
  );
  if (selector.revision !== undefined && !rows.length) throw Error('找不到任务绑定的工作流版本');
  return rows.length ? {revision: Number(rows[0].revision), graph: parseWorkflow(rows[0].definition)} : {revision:0, graph:initial};
}
