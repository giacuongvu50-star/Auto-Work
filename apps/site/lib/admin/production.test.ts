import { beforeEach, describe, expect, it, vi } from 'vitest';
import { productionFilter, productionLink, safeProductionRequest } from './productionTypes';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ auth: vi.fn(), connect: vi.fn(), query: vi.fn(), release: vi.fn() }));
vi.mock('@/lib/admin/session', () => ({ requireAdminSession: mocks.auth }));
vi.mock('@/lib/db/client', () => ({ getPool: () => ({ connect: mocks.connect }) }));
import { getProductionHealthSummary, getProductionSnapshot } from './production';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ id: 'admin' });
  mocks.connect.mockResolvedValue({ query: mocks.query, release: mocks.release });
});
const id = '162c435f-8371-4b47-bf34-7e104fe7eaa5';
describe('production metadata boundary', () => {
  it('drops account data, media URLs, prompts and arbitrary service errors', () => {
    const output = safeProductionRequest({ id, kind: 'video', status: 'ready', phase: 'trial', createdAt: new Date('2026-10-30T00:00:00Z'),
      userId: 'private-user', fileId: 'private-file', apiKey: 'private-key', prompt: 'private-idea', url: 'https://private.example', error: 'private-error' });
    expect(Object.keys(output).sort()).toEqual(['id', 'kind', 'status', 'phase', 'createdAt'].sort());
    expect(JSON.stringify(output)).not.toContain('private');
    expect(output.status).toBe('ready'); // Never turns provider readiness into creative completion.
  });
  it('normalizes unknown fields without rendering their original contents', () => {
    expect(safeProductionRequest({ id: 'private title', kind: 'constructor', status: 'error: private prompt', phase: 'private', createdAt: 'broken' }))
      .toEqual({ id: '编号不可用', kind: 'unknown', status: 'unknown', phase: null, createdAt: null });
  });
  it('validates query parameters and preserves filters across pagination', () => {
    expect(productionFilter({ page: '-1', kind: 'constructor', status: "' OR 1=1" })).toEqual({ page: 1, kind: '', status: '' });
    const filter = productionFilter({ page: ['3', '4'], kind: 'video', status: 'ready' });
    expect(filter.page).toBe(3);
    expect(productionLink(filter, 2)).toBe('/admin/production?kind=video&status=ready&page=2');
    expect(productionFilter({ page: '1e100' }).page).toBe(1);
  });
  it('rejects unauthenticated reads before connecting to the database', async () => {
    mocks.auth.mockRejectedValue(new Error('login-required'));
    await expect(getProductionSnapshot({ page: 1, kind: '', status: '' })).rejects.toThrow('login-required');
    expect(mocks.connect).not.toHaveBeenCalled();
  });
  it('uses six rows, clamps out-of-range pages, and counts quota units independently of requests', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: 13 }] })
      .mockResolvedValueOnce({ rows: [{ id, kind: 'video', status: 'submitted', phase: 'trial', createdAt: new Date(), prompt: 'private' }] })
      .mockResolvedValueOnce({ rows: [{ total: 20, pending: 12, returned: 5, rejected: 3 }] })
      .mockResolvedValueOnce({ rows: [{ trial: 1, final: 1, standalone: 0 }] })
      .mockResolvedValueOnce({ rows: [] });
    const result = await getProductionSnapshot({ page: 999, kind: 'video', status: 'submitted' });
    expect(result).toMatchObject({ page: 3, pages: 3, total: 13, usage: { trial: 1, final: 1, standalone: 0 } });
    const [query, values] = mocks.query.mock.calls[2];
    expect(query).toContain('LIMIT 6 OFFSET $3');
    expect(values).toEqual(['video', 'submitted', 12]);
    expect(mocks.query.mock.calls[4][0]).toContain('FROM public.video_usage_units');
    expect(mocks.query.mock.calls[4][0]).not.toContain('JOIN');
    expect(JSON.stringify(result)).not.toContain('private');
    expect(mocks.release).toHaveBeenCalledOnce();
  });
  it('propagates query failure, rolls back and releases the connection', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error('database-unavailable')).mockResolvedValueOnce({ rows: [] });
    await expect(getProductionSnapshot({ page: 1, kind: '', status: '' })).rejects.toThrow('database-unavailable');
    expect(mocks.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(mocks.release).toHaveBeenCalledOnce();
  });
  it('aggregates 24h per-kind stats and sanitized AI provider fault attribution', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ kind: 'image', total: 10, returned: 7, rejected: 3, pending: 0 }] })
      .mockResolvedValueOnce({ rows: [{ kind: 'ai_media_media_provider_balance', total: 3, last_seen_at: new Date('2026-12-16T01:00:00Z') }] })
      .mockResolvedValueOnce({ rows: [] });
    const health = await getProductionHealthSummary(24);
    expect(health.windowHours).toBe(24);
    expect(health.byKind).toEqual([{ kind: 'image', total: 10, returned: 7, rejected: 3, pending: 0 }]);
    expect(health.recentFaults[0]).toMatchObject({
      kind: 'ai_media_media_provider_balance',
      count: 3,
    });
    expect(health.recentFaults[0].label).toContain('1008');
  });
});
