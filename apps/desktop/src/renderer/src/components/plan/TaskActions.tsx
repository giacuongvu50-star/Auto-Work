import { useEffect, useId, useRef, useState } from 'react';
import { parsePlanRevisions, planTaskRevision, type PlanTask, type PlanTaskChanges, type TaskMutation } from '@gravity/core';
import { CalendarDays, FilePenLine, Images, Pencil, RefreshCw, Trash2, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

export default function TaskActions({ task, disabled, onComplete, onSaved, onEditCopy, onEditMedia, isVideo = task.format === 'video_script' }: {
  task: PlanTask; disabled?: boolean; onComplete: (taskId?: string) => void;
  onSaved?: () => void; onEditCopy?: () => void; onEditMedia?: () => void; isVideo?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [mode, setMode] = useState<'delete' | 'replace' | 'edit' | null>(null);
  const [draft, setDraft] = useState({ date: '', topic: '', angle: '', goal: '' });
  const original = useRef(draft);
  const [saved, setSaved] = useState('');
  const [preference, setPreference] = useState('');
  const [proposal, setProposal] = useState<TaskMutation | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null), request = useRef(0), working = useRef(false), revision = useRef('');
  const cancelButton = useRef<HTMLButtonElement>(null);
  const titleId = useId(), choicesId = useId();
  useEffect(() => { if (mode) { dialog.current?.showModal(); cancelButton.current?.focus(); } }, [mode]);
  useEffect(() => () => { request.current++; }, [task.id]);
  function open(next: 'delete' | 'replace' | 'edit') {
    revision.current = planTaskRevision(task); setError(''); setSaved(''); setProposal(null); setPreference('');
    original.current = { date: task.date, topic: task.topic, angle: task.angle ?? '', goal: task.goal };
    setDraft(original.current); setMode(next);
  }
  function close() { if (working.current) return; request.current++; setMode(null); }
  async function run(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true; setBusy(true); setError('');
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : '操作失败，请重试'); }
    finally { working.current = false; setBusy(false); }
  }
  async function propose() {
    if (working.current) return;
    const current = ++request.current;
    await run(async () => {
      const result = await window.gravity.plan.proposeReplacement(task.id, revision.current, preference);
      if (current === request.current) setProposal(result);
    });
  }
  async function commit() {
    await run(async () => {
      const input = mode === 'delete' ? { taskId: task.id, expectedRevision: revision.current } : proposal;
      if (!input) return;
      const result = await window.gravity.plan.manageTask(input);
      setMode(null); onComplete(result.taskId);
    });
  }
  const changes: PlanTaskChanges = {};
  for (const field of ['date', 'topic', 'angle', 'goal'] as const) {
    if (draft[field].trim() !== original.current[field]) changes[field] = draft[field].trim();
  }
  async function save() {
    if (!Object.keys(changes).length) return;
    await run(async () => {
      const [input] = parsePlanRevisions([{ taskId: task.id, expectedRevision: revision.current, changes }]);
      await window.gravity.plan.reviseTask(input);
      setMode(null); setExpanded(false);
      setSaved('任务已更新。已有文案和素材保留，可按需继续修改。');
      onSaved?.();
    });
  }
  const locked = disabled || busy || task.status === 'generating';
  const finished = task.status === 'published' || task.status === 'skipped';
  return <>
    <div className="flex flex-wrap gap-2" aria-label="任务操作">
      <Button size="sm" variant="outline" aria-expanded={expanded} aria-controls={choicesId} disabled={locked} onClick={() => { setExpanded(value => !value); setSaved(''); }}><Pencil aria-hidden="true"/>修改任务</Button>
      <Button size="sm" variant="ghost" disabled={locked} onClick={() => open('delete')}><Trash2 aria-hidden="true"/>删除任务</Button>
    </div>
    {saved && <p role="status" className="text-base text-primary">{saved}</p>}
    {expanded && <section id={choicesId} aria-label="选择修改内容" className="space-y-3 border-y border-border py-4">
      <h3 className="text-base font-semibold">想改哪一部分？</h3>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={locked || finished} onClick={() => open('edit')}><CalendarDays aria-hidden="true"/>改选题、目标或日期</Button>
        <Button variant="outline" disabled={locked || finished} onClick={() => open('replace')}><RefreshCw aria-hidden="true"/>换个选题重做</Button>
        {onEditCopy && <Button variant="outline" disabled={locked} onClick={() => { setExpanded(false); onEditCopy(); }}><FilePenLine aria-hidden="true"/>{isVideo ? '改脚本内容' : '改文案内容'}</Button>}
        {onEditMedia && !finished && <Button variant="outline" disabled={locked} onClick={() => { setExpanded(false); onEditMedia(); }}>{isVideo ? <Video aria-hidden="true"/> : <Images aria-hidden="true"/>}{isVideo ? '改画面、分镜或台词' : '改配图'}</Button>}
      </div>
      <p className="text-base text-muted-foreground">{finished ? '这条任务已结束，不能修改任务安排或换题。' : '小调整直接修改原任务；换个选题会从头制作。'}</p>
    </section>}
    {mode && <dialog ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }}
      className="m-auto max-h-[calc(100dvh-48px)] w-[min(560px,calc(100vw-32px))] overflow-auto rounded-xl border border-border bg-background p-6 text-foreground shadow-xl backdrop:bg-black/50">
      <h2 id={titleId} className="text-lg font-semibold">{mode === 'edit' ? '修改任务安排' : mode === 'delete' ? '删除这条任务？' : proposal ? '确认新任务' : '换一个新选题'}</h2>
      {mode === 'edit' ? <form className="mt-4 space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
        <label className="block text-base">选题<Input className="mt-1 text-base" required maxLength={300} value={draft.topic} disabled={busy} onChange={event => setDraft({ ...draft, topic: event.target.value })}/></label>
        <label className="block text-base">切入角度<Textarea className="mt-1 text-base" rows={3} maxLength={2000} value={draft.angle} disabled={busy} onChange={event => setDraft({ ...draft, angle: event.target.value })}/></label>
        <label className="block text-base">内容目标<Textarea className="mt-1 text-base" rows={2} required maxLength={1000} value={draft.goal} disabled={busy} onChange={event => setDraft({ ...draft, goal: event.target.value })}/></label>
        <label className="block text-base">计划日期<Input className="mt-1 text-base" type="date" required value={draft.date} disabled={busy} onChange={event => setDraft({ ...draft, date: event.target.value })}/></label>
        <p className="text-base text-muted-foreground">保存后保留原任务、渠道和内容形式。已有文案与视频不会自动重做。</p>
        {error && <p role="alert" className="text-base text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy} disabled={!Object.keys(changes).length}>保存修改</Button>
          <Button ref={cancelButton} type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
        </div>
      </form> : <>
      <p className="my-3 break-words text-sm">原任务：{task.topic}</p>
      {mode === 'delete' ? <p className="mb-4 text-sm text-muted-foreground">只删除这条任务及其排期，不影响其他任务。已保存素材、原稿和发布记录保留，平台上的作品不会删除。任务删除后不可撤销。</p>
        : proposal?.replacement ? <>
          <dl className="my-4 space-y-3 text-sm"><div><dt className="text-muted-foreground">新选题</dt><dd className="mt-1 font-medium">{proposal.replacement.topic}</dd></div><div><dt className="text-muted-foreground">切入角度</dt><dd className="mt-1">{proposal.replacement.angle}</dd></div><div><dt className="text-muted-foreground">内容目标</dt><dd className="mt-1">{proposal.replacement.goal}</dd></div></dl>
          <p className="mb-4 text-sm text-muted-foreground">确认后替换原任务，沿用平台和日期，从找参考开始制作。旧文案和素材不自动关联新主题。</p>
        </> : <>
          <p className="mb-4 text-sm text-muted-foreground">先看新选题、角度和目标，确认后再替换。原任务在确认前会保留。</p>
          <label className="block text-sm">想换成什么方向？（选填）<Textarea className="mt-2" value={preference} maxLength={1200} rows={3} disabled={busy} onChange={event => setPreference(event.target.value)} placeholder="可以留空；也可以说说不喜欢原选题的原因。"/></label>
        </>}
      {error && <p role="alert" className="my-3 text-sm text-destructive">{error}</p>}
      <div className="mt-5 flex flex-wrap gap-2">
        <Button ref={cancelButton} variant="outline" autoFocus disabled={busy} onClick={close}>保留原任务</Button>
        {mode === 'delete' ? <Button variant="destructive" loading={busy} onClick={() => void commit()}>确认删除这条任务</Button>
          : proposal ? <><Button variant="outline" disabled={busy} onClick={() => { setProposal(null); setError(''); }}>调整方向再生成</Button><Button loading={busy} onClick={() => void commit()}>采用新选题，替换任务</Button></>
          : <Button loading={busy} onClick={() => void propose()}>{busy ? '正在规划新任务…' : '生成新选题'}</Button>}
      </div>
      </>}
    </dialog>}
  </>;
}
