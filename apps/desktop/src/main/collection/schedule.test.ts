import { describe, it, expect, vi } from 'vitest';
import { CollectionSchedule } from './schedule';
function fixture() {
  let now = 1000;
  let context = { key: 'profile-a', generation: 'session-a' };
  let status = { state: 'idle', taskId: null as string | null, publishRecordId: null as string | null, message: '', receipt: null as { metricEntryId: string } | null };
  let candidates = ['a', 'b'].map(id => ({ id, accountId: 'account', title: id, fingerprint: id }));
  const storage = new Map<string, string>();
  const start = vi.fn(async (_account: string, id: string) => { status = { ...status, state: 'collecting', taskId: `task-${id}`, publishRecordId: id, receipt: null }; });
  const deps = { context: () => context, read: (key: string) => storage.get(key) || null, write: (key: string, value: string) => { storage.set(key, value); }, candidates: async () => candidates,
    ready: vi.fn(() => null as string | null), status: () => status, start, cancel: vi.fn(() => { status.state = 'cancelled'; }), now: () => now };
  const scheduler = new CollectionSchedule(deps);
  return { scheduler, deps, start, setNow: (n: number) => { now = n; }, setContext: (key: string) => { context = { key, generation: key }; }, setCandidates: (ids: string[]) => { candidates = ids.map(id => ({ id, accountId: 'account', title: id, fingerprint: id })); },
    finish: (state = 'complete') => { status = { ...status, state, message: '失败原因', receipt: state === 'complete' || state === 'partial' ? { metricEntryId: 'saved' } : null }; },
    setStatus: (value: Partial<typeof status>) => { status = { ...status, ...value }; },
    enable: async () => { scheduler.configure({ enabled: true, intervalHours: 6 }); await new Promise(resolve => setTimeout(resolve, 0)); } };
}
describe('scheduled published work collection', () => {
  it('only records success after a receipt, serializes works, persists six hours across restarts', async () => {
    const f = fixture(); await f.enable();
    expect(f.start.mock.calls.map(c => c[1])).toEqual(['a']);
    expect(f.scheduler.state().works[0].lastSuccess).toBeUndefined();
    await f.scheduler.tick(); expect(f.start).toHaveBeenCalledTimes(1);
    f.finish(); await f.scheduler.tick();
    expect(f.start.mock.calls.map(c => c[1])).toEqual(['a', 'b']);
    f.finish('partial'); await f.scheduler.tick();
    expect(f.scheduler.state().works[1].result).toBe('已保存部分指标');
    const restarted = new CollectionSchedule(f.deps);
    f.setNow(6 * 3600_000); await restarted.tick(); expect(f.start).toHaveBeenCalledTimes(2);
    f.setNow(6 * 3600_000 + 1000); await restarted.tick(); expect(f.start).toHaveBeenCalledTimes(3);
  });
  it('retries failed work in thirty minutes without starving later works', async () => {
    const f = fixture(); await f.enable(); f.finish('failed'); await f.scheduler.tick();
    expect(f.start.mock.calls.map(c => c[1])).toEqual(['a', 'b']);
    expect(f.scheduler.state().works[0]).toMatchObject({ nextAt: 1801000 });
    expect(f.scheduler.state().works[0].result).toContain('失败原因');
  });
  it('pause allows the current save but prevents the next work', async () => {
    const f = fixture(); await f.enable(); f.scheduler.configure({ enabled: false, intervalHours: 6 });
    await new Promise(resolve => setTimeout(resolve, 0)); f.finish(); await f.scheduler.tick();
    expect(f.start).toHaveBeenCalledTimes(1); expect(f.scheduler.state().works[0].lastSuccess).toBe(1000);
  });
  it('does not mistake a manual receipt for its own or cancel a manual task', async () => {
    const f = fixture(); await f.enable(); f.setStatus({ state: 'complete', taskId: 'manual', receipt: { metricEntryId: 'manual-saved' } });
    await f.scheduler.tick(); expect(f.scheduler.state().works[0].lastSuccess).toBeUndefined();
    expect(f.deps.cancel).not.toHaveBeenCalled();
  });
  it('defers while busy and notices new works after an earlier collection', async () => {
    const f = fixture(); f.deps.ready.mockReturnValue('窗口已隐藏'); await f.enable(); expect(f.start).not.toHaveBeenCalled();
    f.deps.ready.mockReturnValue(null); f.setCandidates(['new']); await f.scheduler.tick(); expect(f.start).toHaveBeenCalledWith('account', 'new');
  });
  it('isolates profiles and cancels only the old owned task', async () => {
    const f = fixture(); await f.enable(); f.setContext('other'); await f.scheduler.tick();
    expect(f.deps.cancel).toHaveBeenCalledOnce(); expect(f.scheduler.state().enabled).toBe(false); expect(f.scheduler.state().works).toEqual([]);
  });
  it('does not dispatch if paused while the work list is loading', async () => {
    const f = fixture();
    let release!: (value: Awaited<ReturnType<typeof f.deps.candidates>>) => void;
    f.deps.candidates = () => new Promise(resolve => { release = resolve; });
    f.scheduler.configure({ enabled: true, intervalHours: 6 });
    f.scheduler.configure({ enabled: false, intervalHours: 6 });
    release([{ id: 'a', accountId: 'account', title: 'a', fingerprint: 'a' }]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.start).not.toHaveBeenCalled();
  });
  it('rejects unsupported intervals without changing the schedule', () => {
    const f = fixture();
    expect(() => f.scheduler.configure({ enabled: true, intervalHours: 1 as 6 })).toThrow('参数不合法');
    expect(f.scheduler.state().enabled).toBe(false);
  });
  it('recovers an interrupted read after the durable retry delay', async () => {
    const f = fixture(); f.setCandidates(['a']); await f.enable(); f.setStatus({ state: 'idle', taskId: null, publishRecordId: null });
    const restarted = new CollectionSchedule(f.deps); await restarted.tick(); expect(f.start).toHaveBeenCalledTimes(1);
    f.setNow(1801000); await restarted.tick(); expect(f.start).toHaveBeenCalledTimes(2);
  });
});
