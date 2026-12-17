/** Safe operational metadata only. Never add content, account IDs or asset URLs here. */
export const PRODUCTION_PAGE_SIZE = 6;
export const mediaLabels = { video: '视频', image: '图片', speech: '声音', vision: '画面理解', search: '资料检索' } as const;
export const statusLabels = { reserved: '提交结果待核对', submitted: '已提交模型', ready: '结果可获取', completed: '接口已返回', rejected: '请求未完成' } as const;
export type ProductionKind = keyof typeof mediaLabels;
export type ProductionStatus = keyof typeof statusLabels;
export type ProductionFilter = { page: number; kind: ProductionKind | ''; status: ProductionStatus | '' };
export type ProductionRequest = {
  id: string; kind: ProductionKind | 'unknown'; status: ProductionStatus | 'unknown';
  createdAt: string | null; phase: 'trial' | 'final' | 'standalone' | null;
};
export type ProductionSnapshot = {
  items: ProductionRequest[]; page: number; pages: number; total: number;
  counts: { total: number; pending: number; returned: number; rejected: number };
  usage: { trial: number; final: number; standalone: number }; fetchedAt: string;
};
export const AI_MEDIA_FAULT_LABELS: Record<string, string> = {
  ai_media_media_provider_balance: '供应商余额不足 / 套餐不支持按量（1008）',
  ai_media_media_provider_payment: '供应商欠费或需充值（402）',
  ai_media_media_provider_auth: 'API Key 鉴权失败或地域不匹配（401/1004）',
  ai_media_media_provider_model: '模型权限或套餐档位受限',
  ai_media_media_provider_busy: '供应商接口触发限流（429/1002）',
  ai_media_media_provider_usage_limit: '供应商配额/周期上限已满（2056）',
  ai_media_media_provider_error: '供应商服务端异常（5xx）',
};
export type ProductionKindStat = {
  kind: ProductionKind | 'unknown';
  total: number;
  returned: number;
  rejected: number;
  pending: number;
};
export type ProductionFaultStat = {
  kind: string;
  label: string;
  count: number;
  lastSeenAt: string | null;
};
export type ProductionHealthSummary = {
  windowHours: number;
  byKind: ProductionKindStat[];
  recentFaults: ProductionFaultStat[];
};
const member = <T extends object>(map: T, value: unknown): value is keyof T => typeof value === 'string' && Object.prototype.hasOwnProperty.call(map, value);
export function productionFilter(params: Record<string, string | string[] | undefined>): ProductionFilter {
  const single = (key: string) => Array.isArray(params[key]) ? params[key]?.[0] : params[key];
  const page = Number(single('page') ?? 1), kind = single('kind'), status = single('status');
  return { page: Number.isSafeInteger(page) && page > 0 ? page : 1, kind: member(mediaLabels, kind) ? kind : '', status: member(statusLabels, status) ? status : '' };
}
export function safeProductionRequest(row: Record<string, unknown>): ProductionRequest {
  const created = row.createdAt instanceof Date ? row.createdAt : new Date(String(row.createdAt ?? ''));
  return {
    id: typeof row.id === 'string' && /^[a-f0-9-]{36}$/i.test(row.id) ? row.id : '编号不可用',
    kind: member(mediaLabels, row.kind) ? row.kind : 'unknown',
    status: member(statusLabels, row.status) ? row.status : 'unknown',
    createdAt: Number.isFinite(created.getTime()) ? created.toISOString() : null,
    phase: row.phase === 'trial' || row.phase === 'final' || row.phase === 'standalone' ? row.phase : null,
  };
}
export function productionLink(filter: ProductionFilter, page: number) {
  const params = new URLSearchParams();
  if (filter.kind) params.set('kind', filter.kind);
  if (filter.status) params.set('status', filter.status);
  if (page > 1) params.set('page', String(page));
  return '/admin/production' + (params.size ? `?${params}` : '');
}
