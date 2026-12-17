import { useEffect, useRef, useState } from 'react';
import type { Channel, ContentVariant, GeneratedContent, PlanTask } from '@gravity/core';
import { Check, ChevronLeft, ChevronRight, Globe, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import WorkshopTaskSelect from '../../workspace/tasks/WorkshopTaskSelect';
import GeneratedImagePreview from '../../images/GeneratedImagePreview';
import OpenInPlayer from '../../generation/OpenInPlayer';
import { useWorkshopMemory } from '../../workspace/tasks/useWorkshopMemory';
import { mediaJobBusy, useMediaJobs, type MediaJob } from '../../generation/useMediaJobs';
import type { MediaFormat } from '../../generation/MediaFormatChoice';
import './marketing-video.css';

export function marketingCandidates(content: GeneratedContent | null, kind: 'copy' | 'image' | 'video' = 'video'): ContentVariant[] {
  const created = (variant: ContentVariant) => Number.parseInt(variant.id.split('_')[1] ?? '', 36) || 0;
  return (content?.variants.filter(variant => variant.notes?.startsWith({ copy: '网址营销文案', image: '网址营销图片', video: '网址营销视频' }[kind])) ?? [])
    .sort((a, b) => created(a) - created(b) || a.id.localeCompare(b.id));
}
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const labels: Record<string, string> = { queued: '排队中', running: '制作中', succeeded: '成片已保存', partial: '部分完成', failed: '生成失败', paused: '已暂停', interrupted: '已中断', cancelled: '已结束' };
export default function MarketingVideoPanel({ initialKind = 'video', tasks, onChooseCreation, onNavigate, onOpenTask, onGenerated, onUseMedia }: {
  initialKind?: 'copy' | 'image' | 'video';
  tasks: PlanTask[];
  onChooseCreation?: (channel: Channel, format: MediaFormat) => void;
  onNavigate?: (page: 'calendar') => void;
  onOpenTask?: (taskId: string) => void;
  onGenerated?: (info: { filePath: string; mimeType: string }) => void;
  onUseMedia?: (paths: string[], kind: 'image' | 'video') => void;
}) {
  const [kind, setKind] = useState<'copy' | 'image' | 'video'>(initialKind);
  const isVideo = kind === 'video';
  const noun = { copy: '文案', image: '图片', video: '视频' }[kind];
  const available = tasks.filter(task => isVideo ? task.format === 'video_script' : task.format !== 'video_script');
  const [picked, setPicked] = useWorkshopMemory(`task:${kind}`);
  const task = available.find(item => item.id === picked) ?? available[0];
  const taskId = task?.id ?? '';
  const [url, setUrl] = useWorkshopMemory(`marketing:url:${tasks[0]?.planId ?? "new"}`);
  const [brief, setBrief] = useWorkshopMemory(`marketing:brief:${tasks[0]?.planId ?? "new"}`);
  const [reference, setReference] = useWorkshopMemory(`marketing:reference:${tasks[0]?.planId ?? "new"}`);
  const [pickedVariant, setVariant] = useWorkshopMemory(`marketing:variant:${kind}:${taskId}`);
  const [voice, setVoice] = useWorkshopMemory(`marketing:voice:${taskId}`, 'female', ['female', 'male']);
  const [content, setContent] = useState<GeneratedContent | null>(null);
  const [loading, setLoading] = useState(false);
  const [dirty, setDirty] = useState(false);
  const pendingEdits = useRef(new Map<string, GeneratedContent>());
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sources, setSources] = useState<string[]>([]);
  const { jobs, refresh, error: queueError } = useMediaJobs();
  const scope = useRef(taskId); scope.current = taskId;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const live = (id: string) => mounted.current && scope.current === id;
  const candidates = content?.taskId === taskId ? marketingCandidates(content, kind) : [];
  const index = Math.max(0, candidates.findIndex(variant => variant.id === pickedVariant));
  const current = candidates[index];
  const related = jobs.filter(job => job.taskId === taskId && job.scope === (kind === 'image' ? 'marketing:image' : 'marketing'));
  const busy = !!stage || loading;
  const readOnly = !task || ['published', 'skipped', 'generating'].includes(task.status);
  const running = related.some(mediaJobBusy);
  const jobFor = (variant?: ContentVariant) => [...related].reverse().find(job => job.variantId === variant?.id && (kind === 'image' ? job.pages[0]?.input.prompt === variant?.coverIdea : job.pages[0]?.input.script === variant?.body && job.pages[0]?.input.title === variant?.title && job.pages[0]?.input.voice === voice));
  const matchingJob = jobFor(current);
  const currentJob = matchingJob ?? [...related].reverse().find(job => job.variantId === current?.id);
  const matchesCurrent = !!matchingJob && matchingJob.id === currentJob?.id;
  const output = currentJob?.pages[0]?.result;
  const selected = !!output?.assetId && !!content?.usedAssetIds.includes(output.assetId);

  useEffect(() => {
    let disposed = false;
    setContent(null); setDirty(false); setError(''); setNotice(''); setSources([]); setLoading(true);
    (task?.contentId ? window.gravity.content.get(task.contentId) : Promise.resolve(null))
      .then(value => { if (!disposed) {
        const pending = pendingEdits.current.get(taskId);
        const restored = pending && pending.id === value?.id ? pending : value;
        setContent(restored); setDirty(restored === pending && !!pending);
      } })
      .catch(err => { if (!disposed) setError(errorText(err)); })
      .finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [taskId, task?.contentId]);

  async function perform(label: string, work: (id: string) => Promise<void>) {
    if (busy) return;
    const id = taskId; setStage(label); setError(''); setNotice('');
    try { await work(id); } catch (err) { if (live(id)) setError(errorText(err)); }
    finally { if (mounted.current) setStage(''); }
  }
  const research = () => perform('正在读取产品资料并同步官网素材…', async id => {
    const result = await window.gravity.marketing.research(url.trim());
    if (!live(id)) return;
    if (!result.ok) throw new Error(result.gaps.join('；') || '网址读取失败，请粘贴产品资料后继续');
    setBrief(result.text); setSources(result.sources.map(source => source.url));
    setNotice(['资料已读取，请核对功能、受众和卖点后生成方案。', result.assetNotice, ...result.gaps].filter(Boolean).join(' '));
  });
  const generate = () => perform('正在整理三个营销方案…', async id => {
    if (dirty && !await save(id)) return;
    const next = await window.gravity.marketing.generate({ taskId: id, url: url.trim(), brief, reference, ...(isVideo ? {} : { kind }) });
    if (!live(id)) return;
    setContent(next); setDirty(false); pendingEdits.current.delete(id);
    setVariant(marketingCandidates(next, kind).slice(-3)[0]?.id ?? '');
    setNotice(isVideo ? '三个方案已保存。先检查脚本，再选择生成视频。' : '三个方案已保存。可逐条编辑并选用。');
  });
  function edit(patch: Partial<ContentVariant>) {
    if (!current || !content) return;
    const next = { ...content, variants: content.variants.map(v => v.id === current.id ? { ...v, ...patch } : v) };
    pendingEdits.current.set(taskId, next); setContent(next); setDirty(true);
  }
  async function save(id: string) {
    if (!content || content.taskId !== id) throw new Error('请先生成营销方案');
    const result = await window.gravity.content.update(content.id, { variants: content.variants, expectedRevision: content.revision });
    if (!live(id)) return null;
    const next = { ...content, variants: result?.variants ?? content.variants, revision: result?.revision ?? content.revision };
    pendingEdits.current.delete(id); setDirty(false); setContent(next); return next;
  }
  const renderVideos = (all: boolean) => perform(`正在保存方案并加入${noun}队列…`, async id => {
    if (kind === 'image') {
      const access = await window.gravity.settings.creationAccess();
      if (!access.minimax) throw new Error('请在模型设置中配置 MiniMax API Key 或登录托管平台后再生成图片');
    }
    const status = isVideo ? await window.gravity.settings.minimaxKeyStatus() : { configured: true, accessError: undefined };
    if (!live(id)) return;
    if (!status.configured || status.accessError) throw new Error(status.accessError || '请在设置中配置 MiniMax 配音密钥后再制作视频');
    const next = await save(id);
    if (!next) return;
    const wanted = next.variants.filter(v => all ? candidates.slice(-3).some(c => c.id === v.id) : v.id === current?.id);
    if (wanted.some(variant => !variant.title.trim() || !variant.body.trim())) throw new Error('请填写每个待制作方案的标题和配音文案');
    if (kind === 'image' && wanted.some(variant => !variant.coverIdea?.trim())) throw new Error('请填写每个方案的画面描述');
    let started = 0;
    try {
      for (const variant of wanted) {
        if (!live(id)) return;
        const existing = jobFor(variant);
        if (existing?.state === 'succeeded' || mediaJobBusy(existing)) continue;
        if (existing && ['paused', 'interrupted', 'failed', 'partial'].includes(existing.state)) await window.gravity.mediaJobs.resume(existing.id);
        else await window.gravity.mediaJobs.start(kind === 'image'
          ? { taskId: id, variantId: variant.id, kind: 'image', scope: 'marketing:image', pages: [{ index: 0, input: { prompt: variant.coverIdea!, quality: 'standard', imagePurpose: 'cover', aspectRatio: '3:4' } }] }
          : { taskId: id, variantId: variant.id, kind: 'explain', scope: 'marketing', pages: [{ index: 0, input: { script: variant.body, title: variant.title, targetSeconds: 60, voice } }] });
        started++;
      }
      if (live(id)) setNotice(started ? `${started} 个方案已加入后台队列，可离开页面；完成后回来选用作品。` : '这些方案已在制作或已完成，无需重复生成。');
    } finally { await refresh(); }
  });
  const select = () => perform('正在关联选中的作品…', async id => {
    if (!currentJob || !matchesCurrent) return;
    if (!await save(id)) return;
    const result = await window.gravity.marketing.select(currentJob.id);
    if (!live(id)) return;
    if (content) setContent(await window.gravity.content.get(content.id));
    if (!live(id)) return;
    onGenerated?.({ filePath: result.filePath, mimeType: isVideo ? 'video/mp4' : (output?.mimeType || 'image/png') });
    if (onUseMedia) onUseMedia([result.filePath], isVideo ? 'video' : 'image');
    else if (onOpenTask) onOpenTask(id);
    else onNavigate?.('calendar');
    setNotice('已将此方案和作品带入任务。在发布日历检查账号、配文与时间后安排发布。');
  });
  const selectCopy = () => perform('正在选用文案…', async id => {
    if (!current || !await save(id)) return;
    await window.gravity.marketing.selectCopy({ taskId: id, variantId: current.id });
    if (!live(id)) return;
    if (content) setContent(await window.gravity.content.get(content.id));
    if (!live(id)) return;
    if (onOpenTask) onOpenTask(id);
    else onNavigate?.('calendar');
    setNotice('已将此文案设为任务首选方案，请在发布日历检查后安排发布。');
  });
  const queueAction = (job: MediaJob, action: 'pause' | 'resume' | 'cancel') => perform('正在更新制作队列…', async () => { await window.gravity.mediaJobs[action](job.id); await refresh(); });

  return <section className="marketing-video" aria-label="网址创作">
    <header className="marketing-video-heading"><Globe size={24} aria-hidden="true"/><div><h2>从产品网址开始，做好下一条营销{noun}</h2><p>核对资料，比较三个表达角度，再把满意的作品加入发布计划。</p></div></header>
    <div className="marketing-video-actions" role="group" aria-label="创作类型">{(['copy', 'image', 'video'] as const).map(value => <Button key={value} variant={kind === value ? 'default' : 'outline'} aria-pressed={kind === value} disabled={busy} onClick={() => { if (dirty) void perform('正在保存当前编辑…', async id => { if (await save(id)) setKind(value); }); else setKind(value); }}>{({ copy: '文案', image: '图片', video: '视频' })[value]}</Button>)}</div>
    <WorkshopTaskSelect tasks={available} value={taskId} onChange={nextId => { if (!dirty) setPicked(nextId); else void perform('正在保存当前任务的编辑…', async id => { if (await save(id)) setPicked(nextId); }); }} disabled={busy} label={`营销${noun}所属任务`}/>
    {!task && <div className="marketing-video-empty"><h3>先为这条{noun}选择任务</h3><p>产品资料、文案和制作结果会保存在同一个任务中。</p>{onChooseCreation && <Button onClick={() => onChooseCreation(isVideo ? 'douyin' : 'xiaohongshu', isVideo ? 'video_script' : 'note')}>{isVideo ? '创建抖音视频任务' : '创建小红书图文任务'}</Button>}</div>}
    {task && <>
      {readOnly && <p role="status">此任务当前仅供查看，请另建任务或恢复任务后再创作。</p>}
      <div className="marketing-video-grid">
        <fieldset disabled={busy || readOnly} className="marketing-video-brief">
          <legend>产品资料</legend>
          <label htmlFor="marketing-url">产品网址</label><div className="marketing-video-url"><Input id="marketing-url" type="url" value={url} maxLength={2000} onChange={e => setUrl(e.target.value)} placeholder="https://你的产品官网"/><Button variant="outline" disabled={!url.trim()} onClick={research}>读取网址</Button></div>
          <p>重新读取会替换下方资料。读取受限时，可保留网址并手动粘贴产品介绍。</p>
          {sources.length > 0 && <details><summary>已读取 {sources.length} 个资料页面</summary><ul>{sources.map(source => <li key={source}>{source}</li>)}</ul></details>}
          <label htmlFor="marketing-brief">确认产品信息与卖点</label><Textarea id="marketing-brief" value={brief} maxLength={18000} onChange={e => setBrief(e.target.value)} placeholder="产品是什么、适合谁、解决什么问题？请保留能核实的功能和使用条件。"/>
          <label htmlFor="marketing-reference">参考表达 <span>（可选）</span></label><Textarea id="marketing-reference" value={reference} maxLength={2000} onChange={e => setReference(e.target.value)} placeholder="例如：先提出用户困扰，再用一个具体场景说明价值。也可以粘贴你喜欢的短视频结构。"/>
          <p>参考由你提供；当前不会自动抓取热门视频。</p>
          <Button disabled={!url.trim() || !brief.trim() || running} onClick={generate}>{candidates.length ? '再生成三个方案' : '生成三个营销方案'}</Button>
        </fieldset>
        <div className="marketing-video-results" aria-label="营销方案与作品">
          <div className="marketing-video-results-heading"><h3>比较方案，选出最适合的一条</h3><p>{isVideo ? '图文要点卡片 + 配音，约 1 分钟，实际时长随文案变化。抖音使用竖屏，其余渠道使用横屏。' : kind === 'image' ? '先比较画面方案，再制作 3:4 竖版配图。图片不含文字，发布配文单独编辑。' : '按任务渠道生成完整配文，选用后进入发布日历。'}</p></div>
          {!current ? <div className="marketing-video-empty"><h3>{loading ? '正在读取已保存方案…' : '三个角度，同一个产品'}</h3><p>痛点切入、使用场景、价值解释。生成后可逐条修改，不会替换任务里已有的文案。</p></div> : <>
            <nav className="marketing-video-candidate-nav" aria-label="切换营销方案"><Button variant="outline" size="icon" aria-label="上一个方案" disabled={index === 0 || busy} onClick={() => setVariant(candidates[index - 1]!.id)}><ChevronLeft size={18}/></Button><span>方案 {index + 1} / {candidates.length}</span><Button variant="outline" size="icon" aria-label="下一个方案" disabled={index >= candidates.length - 1 || busy} onClick={() => setVariant(candidates[index + 1]!.id)}><ChevronRight size={18}/></Button></nav>
            <p className="marketing-video-angle">{dirty ? '有未保存的编辑 · ' : ''}{current.notes?.split('\n')[0]}</p>
            <fieldset disabled={busy || readOnly || mediaJobBusy(currentJob)} className="marketing-video-script"><legend>{isVideo ? '检查并编辑脚本' : '检查并编辑方案'}</legend>
              <label htmlFor="marketing-title">{isVideo ? '视频标题' : '发布标题'}</label><Input id="marketing-title" maxLength={80} value={current.title} onChange={e => edit({ title: e.target.value })}/>
              <label htmlFor="marketing-script">{isVideo ? '配音文案' : '发布正文'}</label><Textarea id="marketing-script" maxLength={isVideo ? 1200 : 6000} value={current.body} onChange={e => edit({ body: e.target.value })}/>
              <label htmlFor="marketing-tags">发布标签（用空格分隔）</label><Input id="marketing-tags" value={current.hashtags.join(' ')} onChange={e => edit({ hashtags: e.target.value.split(/\s+/).filter(Boolean).slice(0, 5) })}/>
              {kind === 'image' && <><label htmlFor="marketing-image-prompt">画面描述</label><Textarea id="marketing-image-prompt" maxLength={4000} value={current.coverIdea ?? ''} onChange={e => edit({ coverIdea: e.target.value })}/></>}
              {isVideo && <><label htmlFor="marketing-voice">配音声音</label><select id="marketing-voice" value={voice} onChange={e => setVoice(e.target.value)}><option value="female">女声</option><option value="male">男声</option></select></>}
            </fieldset>
            <div className="marketing-video-actions"><Button variant="outline" disabled={busy || readOnly} onClick={() => perform('正在保存脚本…', async id => { if (await save(id)) setNotice(isVideo ? '脚本已保存。' : '方案已保存。'); })}>{isVideo ? '保存脚本' : '保存方案'}</Button>{kind === 'copy' ? <Button disabled={busy || readOnly || !current.title.trim() || !current.body.trim()} onClick={selectCopy}>选用文案并去排期</Button> : <><Button disabled={busy || readOnly || running || !current.body.trim() || !current.title.trim()} onClick={() => renderVideos(false)}>制作当前{noun}</Button><Button variant="outline" disabled={busy || readOnly || running || candidates.length < 3} onClick={() => renderVideos(true)}>制作最新三个方案</Button></>}</div>
            {kind !== 'copy' && <p className="marketing-video-cost">{isVideo ? '制作将调用已配置的配音服务，消耗视频额度；每条单独计量，失败后可继续未完成项。' : '制作会调用已配置的绘图服务并消耗额度。每张单独计量，失败后可继续。'}</p>}
            {kind !== 'copy' && currentJob && <div className="marketing-video-output"><strong>{kind === 'image' && currentJob.state === 'succeeded' ? '图片已保存' : labels[currentJob.state] ?? currentJob.state}</strong><p>{currentJob.message || currentJob.pages[0]?.stage}</p>{output?.error && <p role="alert">{output.error}</p>}
              {!matchesCurrent && <p>{isVideo ? '脚本或声音已调整。旧批次仍可查看或结束，请重新制作后选用。' : '画面描述已调整。旧批次仍可查看或结束，请重新制作后选用。'}</p>}
              {output?.ok && output.filePath && !output.placeholder && <>{isVideo ? <OpenInPlayer filePath={output.filePath} label="预览这条成片"/> : <GeneratedImagePreview key={output.filePath} filePath={output.filePath} title={current.title}/>}{matchesCurrent && <Button disabled={busy || readOnly} onClick={select}><Check size={16} aria-hidden="true"/>{selected ? '已选用 · 前往排期' : isVideo ? '选用成片并去排期' : '选用图片并去排期'}</Button>}</>}
              <div className="marketing-video-actions">{mediaJobBusy(currentJob) && <Button variant="outline" disabled={busy} onClick={() => queueAction(currentJob, 'pause')}>暂停后续制作</Button>}{['failed', 'partial', 'paused', 'interrupted'].includes(currentJob.state) && <Button variant="outline" disabled={busy || readOnly || mediaJobBusy(currentJob)} onClick={() => queueAction(currentJob, 'resume')}>继续制作</Button>}{['queued', 'running', 'paused', 'interrupted'].includes(currentJob.state) && <Button variant="ghost" disabled={busy} onClick={() => queueAction(currentJob, 'cancel')}>结束此批次</Button>}</div>
            </div>}
          </>}
        </div>
      </div>
    </>}
    {stage && <p className="marketing-video-status" role="status"><Loader2 size={18} className="animate-spin" aria-hidden="true"/>{stage}</p>}
    {notice && <p className="marketing-video-status" role="status">{notice}</p>}
    {(error || queueError) && <p className="marketing-video-error" role="alert">{error || queueError}</p>}
  </section>;
}
