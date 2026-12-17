import { useEffect, useRef, useState } from 'react';
import { CHANNEL_LABELS, type Channel } from '@gravity/core';
import { Check, Clock3, CircleAlert, LoaderCircle, ChevronDown, ChevronLeft, ChevronRight, ArrowRight } from 'lucide-react';
import ChannelIcon from '@/components/layout/ChannelIcon';
import type { ScheduledWork, CollectionScheduleState } from '../../../../shared/collectionSchedule';

const time = (value?: number) => value ? new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '尚无';
// Older saved schedules did not carry channel metadata. Infer it only for grouping,
// never render the stored URL as a user-facing title.
function workChannel(work: ScheduledWork): Channel | undefined {
  if (work.channel) return work.channel;
  const source = work.fingerprint;
  if (source.includes('zhihu.com')) return 'zhihu';
  if (source.includes('bilibili.com')) return 'bilibili';
  if (source.includes('douyin.com')) return 'douyin';
  if (source.includes('xiaohongshu.com')) return 'xiaohongshu';
}
const clean = (value: string) => value.replace(/https?:\/\/[^\s；，]+/g, '作品页面');
export default function AutoCollectionPanel({ onSaved, onResolve }: { onSaved: () => unknown; onResolve?: (work: ScheduledWork) => void }) {
  const [state, setState] = useState<CollectionScheduleState | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(0);
  const [selectedChannel, setSelectedChannel] = useState<Channel | 'unknown' | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const lastSuccess = useRef<number | null>(null);
  useEffect(() => {
    let disposed = false;
    const poll = async () => {
      try {
        const next = await window.gravity.collection.scheduleState();
        if (disposed) return;
        setState(next);
        const latest = Math.max(0, ...next.works.map(work => work.lastSuccess || 0));
        if (lastSuccess.current !== null && latest > lastSuccess.current) void onSavedRef.current();
        lastSuccess.current = latest;
      } catch (e) { if (!disposed) setError(e instanceof Error ? e.message : '读取自动更新状态失败'); }
    };
    void poll();
    const timer = setInterval(() => { void poll(); }, 3000);
    return () => { disposed = true; clearInterval(timer); };
  }, []);
  const configure = async (enabled: boolean, intervalHours: 3 | 6) => {
    setSaving(true); setError('');
    try { setState(await window.gravity.collection.configureSchedule({ enabled, intervalHours })); }
    catch (e) { setError(e instanceof Error ? e.message : '设置未保存'); }
    finally { setSaving(false); }
  };
  if (!state) return error ? <p role="alert">{error}</p> : null;
  const channels = Array.from(new Set(state.works.map(work => workChannel(work) || 'unknown')));
  const currentChannel = selectedChannel && channels.includes(selectedChannel) ? selectedChannel : channels[0];
  const works = state.works.filter(work => (workChannel(work) || 'unknown') === currentChannel);
  const pageCount = Math.max(1, Math.ceil(works.length / 3));
  const currentPage = Math.min(page, pageCount - 1);
  const pageWorks = works.slice(currentPage * 3, currentPage * 3 + 3);
  const label = currentChannel && currentChannel !== 'unknown' ? CHANNEL_LABELS[currentChannel] : '其他渠道';
  return <section className="gravity-auto-collection" aria-label="自动更新作品数据">
    <header className="gravity-auto-collection-heading">
      <div><h2>作品自动更新</h2><p>{state.enabled ? '已开启，按渠道依次更新作品数据' : '开启后，定时更新已发布作品的数据'}</p></div>
      <div className="gravity-auto-collection-controls">
        <select aria-label="作品数据更新间隔" className="gravity-channel-choice" value={state.intervalHours} disabled={saving} onChange={e => void configure(state.enabled, Number(e.target.value) as 3 | 6)}><option value={3}>每 3 小时</option><option value={6}>每 6 小时</option></select>
        <button type="button" className="wb-link" disabled={saving} onClick={() => void configure(!state.enabled, state.intervalHours)}>{saving ? '保存中…' : state.enabled ? '暂停自动更新' : '开启自动更新'}</button>
      </div>
    </header>
    {error && <p role="alert">{clean(error)}</p>}
    {!!channels.length && <>
      <div className="gravity-auto-channel-tabs" role="group" aria-label="按渠道查看采集任务">
        {channels.map(channel => <button key={channel} type="button" aria-pressed={currentChannel === channel} onClick={() => { setSelectedChannel(channel); setPage(0); }}>
          {channel !== 'unknown' && <ChannelIcon channel={channel} size={22} />}
          <span>{channel === 'unknown' ? '其他渠道' : CHANNEL_LABELS[channel]}</span>
          <span className="gravity-auto-channel-count">{state.works.filter(work => (workChannel(work) || 'unknown') === channel).length}</span>
        </button>)}
      </div>
      <ul className="gravity-auto-work-list" aria-label={`${label}采集任务`}>
        {pageWorks.map((work, index) => {
          const running = state.runningId === work.id;
          const failed = !!work.blocked || !!work.result?.match(/失败|未完成/);
          const saved = work.result?.startsWith('已保存');
          const status = running ? '更新中' : failed ? '待处理' : saved ? work.result === '已保存部分指标' ? '部分已更新' : '已更新' : '待更新';
          const Icon = running ? LoaderCircle : failed ? CircleAlert : saved ? Check : Clock3;
          const title = /^https?:\/\//i.test(work.title) || !work.title.trim() ? `未命名作品 ${currentPage * 3 + index + 1}` : clean(work.title);
          return <li key={work.id}>
            <div className="gravity-auto-work-row">
              <div className="gravity-auto-work-name"><strong>{title}</strong><p>{work.accountName || label}{work.lastSuccess ? ` · 更新于 ${time(work.lastSuccess)}` : ''}</p></div>
              <div className="gravity-auto-work-actions"><span className="gravity-auto-work-status" data-state={running ? 'running' : failed ? 'failed' : 'idle'}><Icon size={16} className={running ? 'animate-spin' : undefined} />{status}</span>{failed && onResolve && <button type="button" className="wb-link" aria-label={`处理问题：${title}`} onClick={() => onResolve(work)}>去处理<ArrowRight size={16} /></button>}</div>
            </div>
            <details className="gravity-auto-work-detail"><summary><span>{failed ? '查看原因' : '更新详情'}</span><ChevronDown size={14} /></summary>
              <p>{failed ? clean(work.blocked || work.result || '') : running ? '正在读取平台数据，完成后自动保存。' : saved ? clean(work.result || '') : '排队等待更新。'}{!work.blocked && !running ? ` 下次更新：${state.enabled ? work.nextAt <= Date.now() ? '排队中' : time(work.nextAt) : '已暂停'}。` : ''}</p>
            </details>
          </li>;
        })}
      </ul>
    </>}
    {!channels.length && <p className="gravity-auto-empty">{state.enabled ? '正在检查已发布作品…' : '开启后会按渠道显示作品任务。'}</p>}
    <footer className="gravity-auto-footer">
    <details className="gravity-auto-help"><summary>运行说明</summary><p>仅更新当前档案。Gravity 需保持运行、窗口可见且电脑未休眠，恢复后补采。首次开启立即采集，之后按每条作品的保存时间计时。暂停后，正在执行的作品会完成保存。</p><p role="status">{clean(state.message)}</p></details>
    {!!works.length && <nav className="gravity-auto-pagination" aria-label="采集任务分页">
      <span aria-live="polite">共 {works.length} 条 · {currentPage + 1} / {pageCount} 页</span>
      {pageCount > 1 && <><button type="button" aria-label="上一页任务" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={18} /></button>
      <button type="button" aria-label="下一页任务" disabled={currentPage === pageCount - 1} onClick={() => setPage(currentPage + 1)}><ChevronRight size={18} /></button></>}
    </nav>}
    </footer>
  </section>;
}
