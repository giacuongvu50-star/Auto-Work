import { useRef, useState } from 'react';
import { CHANNELS, CHANNEL_LABELS, CHANNEL_DEFAULT_FORMAT, CHANNEL_SELECTABLE_FORMATS, type Channel, type ContentFormat, type PlanTask } from '@gravity/core';
import { Check } from 'lucide-react';
import ChannelIcon from '@/components/layout/ChannelIcon';
import ContentFormatMark, { TASK_FORMAT_LABELS } from './ContentFormatMark';
import { Button } from '@/components/ui/button';

export default function NewPlanTaskForm({ initialTask, onCancel, onCreated }: {
  initialTask?: PlanTask; onCancel: () => void; onCreated: (task: PlanTask) => void;
}) {
  const initialChannel = initialTask?.channel ?? 'xiaohongshu';
  const [channel, setChannel] = useState<Channel>(initialChannel);
  const [format, setFormat] = useState<ContentFormat>(initialTask && initialTask.format !== 'answer' && CHANNEL_SELECTABLE_FORMATS[initialChannel].includes(initialTask.format) ? initialTask.format : CHANNEL_DEFAULT_FORMAT[initialChannel]);
  const [topic, setTopic] = useState('');
  const [angle, setAngle] = useState('');
  const [date, setDate] = useState(() => new Date().toLocaleDateString('sv-SE'));
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState('');
  async function submit() {
    if (submitting.current || !topic.trim() || !date) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      const task = await window.gravity.plan.addTask({date,channel,format,topic:topic.trim(),angle:angle.trim(),goal:'内容创作'}) as PlanTask;
      onCreated(task);
    } catch (error) {
      setError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : '创建失败，请重试');
    } finally { submitting.current = false; setBusy(false); }
  }
  const inputClass = 'mt-1 block w-full rounded border border-input bg-background px-3 py-2 text-foreground focus-visible:outline-2 focus-visible:outline-ring';
  return <form aria-label="新增任务" className="gravity-new-task-form border-b border-border bg-muted/30 px-5 py-4" onSubmit={event => {event.preventDefault();void submit();}} onKeyDown={event => {if (event.key === 'Escape' && !busy) {event.preventDefault();onCancel();}}}>
    <fieldset disabled={busy} className="space-y-4">
      <legend className="mb-3 text-sm font-semibold">新增任务</legend>
      <div className="gravity-task-form-controls">
        <fieldset><legend>发布平台</legend><div className="gravity-task-platforms">{CHANNELS.map(c => <label className="gravity-task-choice" key={c}>
          <input type="radio" name="task-platform" aria-label={CHANNEL_LABELS[c]} value={c} checked={channel === c} onChange={() => {
            setChannel(c); if (!CHANNEL_SELECTABLE_FORMATS[c].includes(format)) setFormat(CHANNEL_DEFAULT_FORMAT[c]);
          }}/><ChannelIcon channel={c} size={20}/><span>{CHANNEL_LABELS[c]}</span>
        </label>)}</div></fieldset>
        <fieldset><legend>内容形式</legend><div className="gravity-task-formats">{CHANNEL_SELECTABLE_FORMATS[channel].filter(f => f !== 'answer').map(f => <label key={f} className="gravity-task-choice" data-format={f}>
          <input type="radio" name="task-format" aria-label={TASK_FORMAT_LABELS[f]} value={f} checked={format === f} onChange={() => setFormat(f)}/><ContentFormatMark format={f}/><Check className="gravity-format-check" size={15} aria-hidden="true"/>
        </label>)}</div></fieldset>
        <label className="gravity-task-date"><span>日期</span><input aria-label="任务日期" required type="date" value={date} onChange={event => setDate(event.target.value)}/></label>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="text-sm">选题<input aria-label="任务选题" autoFocus required maxLength={120} className={inputClass} value={topic} onChange={event => setTopic(event.target.value)} placeholder="这条内容想讲什么"/></label>
        <label className="text-sm">切入角度（选填）<input aria-label="切入角度" maxLength={120} className={inputClass} value={angle} onChange={event => setAngle(event.target.value)} placeholder="从哪个场景或问题展开"/></label>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onCancel}>取消</Button><Button type="submit" disabled={!topic.trim() || !date || busy}>{busy ? '创建中…' : '创建任务'}</Button></div>
    </fieldset>
  </form>;
}
