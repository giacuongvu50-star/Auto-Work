import type { CollectionScheduleState, ScheduledWork } from '../../shared/collectionSchedule';

type Context = { key: string; generation: string };
type Candidate = Pick<ScheduledWork, 'id' | 'accountId' | 'title' | 'fingerprint' | 'blocked' | 'channel' | 'accountName'>;
type Status = { state: string; taskId: string | null; publishRecordId: string | null; message: string; receipt?: { metricEntryId?: string } | null };
interface Dependencies {
  context(): Context | null;
  read(key: string): string | null; write(key: string, value: string): void;
  candidates(): Promise<Candidate[]>;
  ready(): string | null;
  status(): Status;
  start(accountId: string, recordId: string): Promise<void>;
  cancel(): void;
  now(): number;
}
const busy = new Set(['preparing', 'collecting', 'waiting_login', 'submitting', 'retryable']);
const retryDelay = 30 * 60_000;
export class CollectionSchedule {
  private working = false;
  private stopped = false;
  private active?: { context: Context; id: string; taskId: string | null };
  private message = '';
  constructor(private deps: Dependencies) {}
  private read(context: Context): CollectionScheduleState {
    try {
      const parsed = JSON.parse(this.deps.read(context.key) || 'null');
      if (parsed && Array.isArray(parsed.works)) return { ...parsed, intervalHours: parsed.intervalHours === 3 ? 3 : 6 };
    } catch { /* A damaged setting must not silently enable collection. */ }
    return { enabled: false, intervalHours: 6, works: [], message: '' };
  }
  private same(context: Context) { const current = this.deps.context(); return current?.key === context.key && current.generation === context.generation; }
  private save(context: Context, state: CollectionScheduleState) { if (this.same(context)) this.deps.write(context.key, JSON.stringify(state)); }
  state(): CollectionScheduleState {
    const context = this.deps.context();
    if (!context) return { enabled: false, intervalHours: 6, works: [], message: '登录并选择档案后可开启' };
    const state = this.read(context);
    return { ...state, message: !state.enabled ? '已暂停自动更新' : this.message || '等待检查已发布作品', runningId: this.active && this.same(this.active.context) ? this.active.id : undefined };
  }
  configure(input: { enabled: boolean; intervalHours: 3 | 6 }) {
    if (typeof input?.enabled !== 'boolean' || ![3, 6].includes(input.intervalHours)) throw Error('自动更新参数不合法');
    const context = this.deps.context();
    if (!context) throw Error('请先登录并选择档案');
    const state = this.read(context);
    if (input.intervalHours !== state.intervalHours) for (const work of state.works) {
      if (work.lastSuccess && work.result?.startsWith('已保存')) work.nextAt = work.lastSuccess + input.intervalHours * 3600_000;
    }
    this.save(context, { ...state, ...input });
    // Pausing does not interrupt an in-flight save; it only stops the next work.
    void this.tick();
    return this.state();
  }
  stop() { this.stopped = true; this.cancelOwned(); }
  private cancelOwned() {
    const status = this.deps.status();
    if (this.active && status.publishRecordId === this.active.id && status.taskId === this.active.taskId && status.state !== 'submitting') {
      try { this.deps.cancel(); } catch { /* A concurrent save is allowed to finish. */ }
    }
  }
  async tick() {
    if (this.working || this.stopped) return;
    this.working = true;
    try { await this.check(); }
    catch (error) { this.message = `检查失败，稍后重试：${error instanceof Error ? error.message : String(error)}`; }
    finally { this.working = false; }
  }
  private async check() {
    if (this.active) {
      const active = this.active;
      if (!this.same(active.context)) { this.cancelOwned(); this.active = undefined; return; }
      const status = this.deps.status();
      const owned = status.taskId === active.taskId && status.publishRecordId === active.id;
      if (owned && busy.has(status.state) && status.state !== 'retryable') { this.message = status.message; return; }
      const state = this.read(active.context);
      const work = state.works.find(w => w.id === active.id);
      if (work) {
        const saved = owned && ['complete', 'partial'].includes(status.state) && !!status.receipt?.metricEntryId;
        if (saved) work.lastSuccess = this.deps.now();
        work.nextAt = this.deps.now() + (saved ? state.intervalHours * 3600_000 : retryDelay);
        work.result = saved ? (status.state === 'partial' ? '已保存部分指标' : '已保存作品数据') : `采集未完成：${owned ? status.message : '采集任务已变化'}；30 分钟后重试`;
        this.save(active.context, state);
      }
      if (owned && status.state === 'retryable') this.cancelOwned();
      this.active = undefined;
    }
    const context = this.deps.context();
    if (!context) { this.message = '等待登录和选择档案'; return; }
    let state = this.read(context);
    if (!state.enabled) return;
    const candidates = await this.deps.candidates();
    if (!this.same(context) || this.stopped) return;
    state = this.read(context); // Respect a pause/interval change while the API was loading.
    state.works = candidates.map(candidate => {
      const previous = state.works.find(w => w.id === candidate.id && w.fingerprint === candidate.fingerprint);
      return { ...(previous ?? { nextAt: this.deps.now() }), ...candidate };
    });
    this.save(context, state);
    if (!state.enabled) return;
    const work = state.works.filter(w => !w.blocked && w.nextAt <= this.deps.now()).sort((a, b) => a.nextAt - b.nextAt)[0];
    if (!work) { this.message = state.works.length ? '等待下次采集；无法采集的作品请查看详情' : '暂无已登记的有效作品'; return; }
    const reason = this.deps.ready();
    if (reason || busy.has(this.deps.status().state)) { this.message = reason || '等待当前手动采集完成'; return; }
    work.lastAttempt = this.deps.now();
    work.nextAt = this.deps.now() + retryDelay; // Durable recovery lease if the process exits mid-read.
    work.result = '采集中；若应用退出，将在 30 分钟后重试';
    this.save(context, state);
    this.message = `正在更新：${work.title}`;
    try {
      await this.deps.start(work.accountId, work.id);
      const status = this.deps.status();
      this.active = { context, id: work.id, taskId: status.taskId };
      if (!this.same(context) || this.stopped) { this.cancelOwned(); this.active = undefined; }
    } catch (error) {
      // Do not overwrite settings changed during a browser wake-up.
      const latest = this.read(context);
      const target = latest.works.find(w => w.id === work.id);
      if (target) target.result = `采集失败：${error instanceof Error ? error.message : String(error)}；30 分钟后重试`;
      this.save(context, latest);
    }
  }
}
