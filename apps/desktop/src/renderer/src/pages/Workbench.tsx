import NewPlanTaskForm from '@/components/plan/NewPlanTaskForm';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Clock, Image, MessageSquare, Send, Paperclip, X, Film, ChevronDown, RefreshCw } from 'lucide-react';
import { channelLabel, hasRealProfile, GUIDE_STAGES, type PlanTask } from '@gravity/core';
import { useChat } from '@/components/chat/ChatProvider';
import { useWorkbenchState } from '@/components/workbench/useWorkbenchState';
import { useWorkbenchGuide } from '@/components/workbench/useWorkbenchGuide';
import { useWorkbenchOverview } from '@/components/workbench/useWorkbenchOverview';
import { useWorkshopMemory } from '@/components/content/workspace/tasks/useWorkshopMemory';
import ChannelIcon from '@/components/layout/ChannelIcon';
import OpenInPlayer from '@/components/content/generation/OpenInPlayer';
import type { ChatAttachmentView } from '@/components/chat/ChatPanel';
import ActivityFeed from '@/components/command/ActivityFeed';
import TodayOverviewCard from '@/components/workbench/TodayOverviewCard';
import LoadErrorBar from '@/components/LoadErrorBar';
import { fileUrl, PLACEHOLDER_TAG } from '@/lib/fileUrl';
import WorkbenchConversation, { type WorkbenchProps } from './WorkbenchConversation';
import './workbench-home.css';

export const WORKBENCH_STATUS: Record<PlanTask['status'], string> = {
  todo: '尚未开始', generating: '正在制作', review: '等待审核', ready: '等待发布', published: '已发布', skipped: '已跳过',
};
export function selectWorkbenchTask(tasks: PlanTask[], saved: string, recentTaskId?: string) {
  const pending = tasks.filter(t => t.status !== 'published' && t.status !== 'skipped');
  return pending.find(t => t.id === saved) ?? pending.find(t => t.id === recentTaskId)
    ?? pending.find(t => t.status === 'generating') ?? pending.find(t => t.status === 'review')
    ?? pending.slice().sort((a, b) => a.date.localeCompare(b.date))[0];
}
export default function Workbench(props: WorkbenchProps & { onConversationChange?: (open: boolean) => void }) {
  const { state, error, refresh } = useWorkbenchState();
  const { onConversationChange } = props;
  useEffect(() => {
    if (!state || !state.line || !hasRealProfile(state.profile)) {
      onConversationChange?.(false);
    }
  }, [state, onConversationChange]);
  if (!state) return <div className="p-6">{error ? <LoadErrorBar message={error} onRetry={() => void refresh()} /> : <p role="status">工作台加载中…</p>}</div>;
  if (!state.line || !hasRealProfile(state.profile)) return <WorkbenchConversation {...props} />;
  return <WorkspaceWorkbench key={state.profile.id} {...props} profileId={state.profile.id} />;
}
function WorkspaceWorkbench(props: WorkbenchProps & { profileId: string; onConversationChange?: (open: boolean) => void }) {
  const { state: stateValue, error, refresh } = useWorkbenchState();
  const state = stateValue!;
  const chat = useChat();
  const [conversation, setConversation] = useState(true);
  const { onConversationChange } = props;
  useEffect(() => {
    onConversationChange?.(conversation);
  }, [conversation, onConversationChange]);
  const [taskContext, setTaskContext] = useState<string | null>(null);
  const [idea, setIdea] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachmentView[]>([]);
  const [picking, setPicking] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [removed, setRemoved] = useState<ChatAttachmentView | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [creatingFirst, setCreatingFirst] = useState(false);
  const homeRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const previousConversation = useRef(false);
  const returnPosition = useRef(0);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (previousConversation.current === conversation) return;
    previousConversation.current = conversation;
    const frame = requestAnimationFrame(() => {
      const main = homeRef.current?.closest('main');
      if (main) main.scrollTop = conversation ? 0 : returnPosition.current;
      if (conversation) backRef.current?.focus({ preventScroll: true });
      else if (returnFocus.current?.isConnected && !returnFocus.current.hasAttribute('disabled')) returnFocus.current.focus({ preventScroll: true });
      else homeRef.current?.querySelector('textarea')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [conversation]);
  const addSuggestion = (text: string) => {
    setIdea(previous => previous.trim() ? `${previous.trimEnd()}\n${text}` : text);
    setFeedback('已加入输入框，你可以改一改再发送。');
    document.getElementById('wb-idea-input')?.focus();
  };
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const pickMedia = async () => {
    if (picking || chat.busy) return;
    setPicking(true); setAttachmentError(''); setFeedback('');
    try {
      const picked = await window.gravity.chat.pickMedia();
      if (!mounted.current) return;
      setFeedback(picked.length ? `已添加 ${picked.length} 个参考，还没有发送。` : '未选择文件，你的想法仍保留在输入框中。');
      setAttachments(previous => [...previous, ...picked.filter(item => !previous.some(old => old.filePath === item.filePath))]);
    } catch (error) { if (mounted.current) setAttachmentError(error instanceof Error ? error.message : '添加失败，请重试。'); }
    finally { if (mounted.current) setPicking(false); }
  };
  const [coverFailed, setCoverFailed] = useState(false);
  const [failedAttachVideos, setFailedAttachVideos] = useState<Record<string, boolean>>({});
  const [savedTask] = useWorkshopMemory(`guide-task:${props.profileId}`);
  const overview = useWorkbenchOverview(props.profileId, props.active !== false && !conversation);
  const data = overview.data;
  const tasks = data?.bundle?.tasks ?? [];
  const recent = data?.contents.slice().sort((a, b) => b.createdAt - a.createdAt)[0];
  const current = selectWorkbenchTask(tasks, savedTask, recent?.taskId);
  const [savedVariant] = useWorkshopMemory(`task-variant:${current?.id}`);
  const guidance=useWorkbenchGuide(props.profileId,props.active!==false&&!conversation&&!!current,current?.id,savedVariant||undefined);
  const next=guidance.guide?.taskId===current?.id?guidance.guide:null;
  const nextAction=next?.actions[0];
  const [nextActionError,setNextActionError]=useState('');
  const continueCurrent=async()=>{setNextActionError('');try{if(nextAction){if(props.onGuideNavigate)await props.onGuideNavigate(nextAction);else if(nextAction.kind!=='navigate')openChat(current?.id??null);else openTask(current);}else if(current)openTask(current);}catch(error){setNextActionError(error instanceof Error?error.message:'暂时无法打开，请重试。');}};
  const nextLabel=nextAction?.label??'打开已保存任务';
  const currentContent = current ? data?.contents.filter(c => c.taskId === current.id || !!current.contentId && c.id === current.contentId).sort((a, b) => b.createdAt - a.createdAt)[0] : undefined;
  const variant = currentContent?.variants[0];
  const cover = variant?.coverAssetId ? data?.assets.find(a => a.id === variant.coverAssetId && a.filePath && !a.deletedAt && !(a.tags ?? []).includes(PLACEHOLDER_TAG) && (a.type === 'image' || a.type === 'screenshot')) : undefined;
  useEffect(() => setCoverFailed(false), [cover?.id, cover?.filePath]);
  useEffect(() => { if (props.highlightedIssue) setConversation(true); }, [props.highlightedIssue]);
  useEffect(() => { if (props.directionDiscussion?.profileId === props.profileId) { setTaskContext(null); setConversation(true); } }, [props.directionDiscussion, props.profileId]);
  useEffect(() => { if (props.active !== false && chat.busy) setConversation(true); }, [chat.busy, props.active]);
  const openChat = (taskId: string | null = null) => { returnPosition.current = homeRef.current?.closest('main')?.scrollTop ?? 0; returnFocus.current = document.activeElement as HTMLElement; setTaskContext(taskId); setConversation(true); };
  const openTask = (task: PlanTask) => props.onNavigateTask ? props.onNavigateTask(task) : props.onOpenTask ? props.onOpenTask(task.id) : props.onNavigate('calendar');
  const sendIdea = () => {
    const text = idea.trim();
    if ((!text && !attachments.length) || chat.busy || picking) return;
    openChat(); chat.send(text || '我添加了参考素材，请先问我最想借鉴的地方，一次只问一个问题。', attachments, { page: 'chat' }); setIdea(''); setAttachments([]); setAttachmentError(''); setRemoved(null); setFeedback('');
  };
  const pending = tasks.filter(t => t.status === 'review');
  const strategyPending = !!state.strategy && !state.strategy.confirmedAt;
  const decisionCount = pending.length + Number(strategyPending);
  const schedule = tasks.filter(t => t.status !== 'skipped' && t.status !== 'published').slice().sort((a, b) => a.date.localeCompare(b.date));
  const planned = tasks.filter(t => t.status !== 'skipped');
  const published = planned.filter(t => t.status === 'published').length;
  const planKnown = !!data && !data.planFailed;
  const direction = state.strategy ? state.strategy.kind === 'product' ? state.strategy.positioning : state.strategy.persona || state.strategy.trackName : '';
  const actionLabel = (t: PlanTask) => t.status === 'review' ? '核对这条作品' : t.status === 'ready' ? '查看发布安排' : t.status === 'published' ? '查看发布记录' : t.status === 'generating' ? '查看制作进度' : '继续这条作品';
  return <>
    <div ref={homeRef} hidden={conversation} className="gravity-workbench-home">
      <header className="wb-welcome"><div><h1>{current ? '接着上次，继续做。' : '从一个想法开始。'}</h1><p>上次的想法还在这里，也可以随时开始新的创作。</p></div><div className="wb-header-actions"><button className="wb-refresh" disabled={overview.loading} onClick={() => void overview.refresh()} aria-label="刷新工作台"><RefreshCw size={15} className={overview.loading ? 'wb-spinning' : undefined}/>{overview.loading ? '刷新中…' : '刷新进度'}</button><button className="wb-link" onClick={() => openChat()}><MessageSquare size={16} />{chat.busy ? '查看正在进行的对话' : '回到对话'}</button></div></header>
      {error && <LoadErrorBar message={error} onRetry={() => void refresh()} />}
      {data?.errors.map(message => <LoadErrorBar key={message} message={message} onRetry={() => void overview.refresh()} />)}
      {creatingFirst && <NewPlanTaskForm onCancel={() => setCreatingFirst(false)} onCreated={task => { setCreatingFirst(false); void overview.refresh(); openTask(task); }} />}
      {state.providerName === 'mock' && <p className="wb-notice" role="status">当前使用演示服务，生成内容不代表真实运营结果。<button className="wb-link" onClick={props.onOpenSettings}>配置创作服务<ArrowRight size={15} /></button></p>}
      <TodayOverviewCard
        profileId={props.profileId}
        tasks={tasks}
        onNavigate={(target) => props.onNavigate(target as Parameters<WorkbenchProps['onNavigate']>[0])}
      />
      <div className="wb-dashboard">
        <section className={`wb-resume wb-glass${cover && !coverFailed ? '' : ' wb-without-cover'}`} aria-label="继续当前作品"><header><span>正在做的这件事</span><span className="wb-task-status">{current ? (guidance.loading?'正在核对进度':GUIDE_STAGES.find(step=>step.id===next?.stage)?.label??'进度待核对') : overview.loading ? '正在读取…' : data?.planFailed ? '计划读取失败' : '准备开始'}</span></header>
          <div className="wb-resume-body"><div className="wb-cover">{cover && !coverFailed ? <img src={fileUrl(cover.filePath!)} alt="当前作品封面" onError={() => setCoverFailed(true)} /> : <div><Image size={30} /><span>{coverFailed ? '封面暂时无法读取' : variant ? '已有文案，尚未关联封面' : '画面会随制作逐步呈现'}</span></div>}</div><div className="wb-resume-copy"><p className="wb-meta">{current ? channelLabel(current.channel) : state.profile?.kind === 'personal' ? '个人起号' : '产品推广'}</p><h2>{current?.topic ?? (overview.loading ? '正在读取当前作品…' : data?.planFailed ? '暂时无法读取当前作品' : '说说你想做什么')}</h2><p>{current ? (next?.how || (guidance.loading?'正在核对已保存的方案、素材和发布状态…':'已有内容保留在任务中，打开后可继续。')) : '一句想法、一段参考视频，或者还没想清楚的问题，都可以先聊聊。'}</p><div className="wb-actions">{current ? <><button className="wb-primary" disabled={guidance.loading} onClick={continueCurrent}>{guidance.loading?'正在核对下一步…':nextLabel}<ArrowRight size={16} /></button><button className="wb-link" disabled={chat.busy} onClick={() => openChat(current.id)}>围绕这件事聊聊</button></> : <>{planKnown && state.strategy?.confirmedAt && <button className="wb-primary" onClick={() => setCreatingFirst(true)}>直接创建第一篇<ArrowRight size={16}/></button>}<button className={planKnown && state.strategy?.confirmedAt ? "wb-link" : "wb-primary"} onClick={() => openChat()}>开始聊聊<ArrowRight size={16} /></button></>}</div></div></div>
          {nextActionError&&<p role="alert">{nextActionError}</p>}{guidance.error&&<div role="alert" className="wb-notice"><p>暂时无法读取下一步，已保存的内容仍可打开。</p><button className="wb-link" onClick={()=>void guidance.refresh()}>重新读取下一步</button></div>}{current && <footer>{variant ? '已有内容已保存' : '选题已保存'}<span>{next?.title??'打开任务查看已保存内容'}</span></footer>}
        </section>
        <section className="wb-idea" aria-label="说出新想法"><h2>有个新想法？直接说。</h2><p>我们一步步把它变成能做的内容。</p><form className="wb-composer wb-glass" onSubmit={e => { e.preventDefault(); sendIdea(); }}><textarea id="wb-idea-input" aria-label="说说你想做什么" placeholder="比如：我想拍一条视频，让别人看懂我的产品能做什么…" value={idea} onChange={e => setIdea(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendIdea(); } }} />{attachments.length > 0 && <div className="wb-attachments" aria-label="已添加的参考">{attachments.map(item => <div className="wb-attachment" key={item.id}>{/^(mp4|mov|webm|m4v)$/i.test(item.ext) ? (failedAttachVideos[item.id] ? <div className="flex flex-col items-center justify-center gap-1 rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground"><Film size={18}/><OpenInPlayer filePath={item.filePath} label="用系统播放器查看"/></div> : <video src={fileUrl(item.filePath)} controls preload="metadata" aria-label={`预览视频 ${item.name}`} onError={() => setFailedAttachVideos(prev => ({ ...prev, [item.id]: true }))} />) : <img src={fileUrl(item.filePath)} alt={`参考图片 ${item.name}`} />}<div><strong>{item.name}</strong><small>{/^(mp4|mov|webm|m4v)$/i.test(item.ext) ? <Film size={13}/> : <Image size={13}/>}参考文件 · 尚未分析画面</small></div><button className="wb-remove" type="button" aria-label={`移除 ${item.name}`} onClick={() => {setAttachments(items => items.filter(a => a.id !== item.id));setRemoved(item);setFeedback(`已移除 ${item.name}`);}}><X size={16}/></button></div>)}</div>}
          {attachmentError && <p className="wb-attachment-error" role="alert">{attachmentError}</p>}
          <footer><button className="wb-attach" type="button" disabled={picking || chat.busy} onClick={() => void pickMedia()}><Paperclip size={17}/>{picking ? '正在选择…' : attachments.length ? '继续添加参考' : '添加图片或视频'}</button><button className="wb-send" type="submit" disabled={chat.busy || picking || (!idea.trim() && !attachments.length)} aria-label="发送想法"><Send size={17} /><span>{chat.busy ? '回复中' : '发送'}</span></button></footer><p className="wb-composer-hint">{attachments.length ? `已添加 ${attachments.length} 个参考。先聊想借鉴什么，再进入制作。` : '添加参考后会显示在这里，也可以只用一句话开始。'}</p></form><div className="wb-suggestions">{['介绍我的产品', '参考喜欢的视频找方向', '还没想好，一起想想'].map(text => <button key={text} onClick={() => addSuggestion(text)}>{text}</button>)}</div><div className="wb-feedback" role="status">{feedback}{removed && <button className="wb-link" onClick={() => {setAttachments(items => [...items, removed]);setRemoved(null);setFeedback('参考已恢复，还没有发送。');}}>撤销移除</button>}</div><p className="wb-input-help">Enter 发送 · Shift + Enter 换行</p></section>
      <aside className="wb-decisions" aria-label="等你决定"><header><h2>等你决定</h2><span>{planKnown ? `${decisionCount} 件` : '尚未读取'}</span></header>{strategyPending && <button className="wb-decision" onClick={() => props.onNavigate('strategy')}><small>定位与规划 · 方向待确认</small><strong>这个方向，符合你的想法吗？</strong><span>核对后，再安排接下来的内容。<ArrowRight size={16} /></span></button>}{pending.slice(0, 3).map(task => <button className="wb-decision" key={task.id} onClick={() => openTask(task)}><small>{channelLabel(task.channel)} · 文案待审核</small><strong>{task.topic}</strong><span>先核对文案；画面制作和发布另有步骤。<ArrowRight size={16} /></span></button>)}{pending.length > 3 && <button className="wb-link" onClick={() => props.onNavigate('review')}>查看全部 {pending.length} 条待审核作品<ArrowRight size={15} /></button>}{planKnown && !decisionCount && <p className="wb-quiet">暂时没有需要你确认的事项，可以继续创作。</p>}<p className="wb-quiet">查看安排，继续推进已确认的内容。</p></aside>
      <section className="wb-summary" aria-labelledby="wb-schedule-heading"><header className="wb-section-heading"><div><h2 id="wb-schedule-heading">接下来的安排</h2><p>先做完眼前这一件，再接着往下走。</p></div><button className="wb-link" onClick={() => props.onNavigate('calendar')}>完整计划与日历<ArrowRight size={16} /></button></header><div className="wb-schedule">{(showAll ? schedule : schedule.slice(0, 3)).map(task => <details key={task.id} data-channel={task.channel}><summary><time dateTime={task.date}>{task.date.slice(5).replace('-', '/')}</time><ChannelIcon channel={task.channel} size={32}/><span className="wb-schedule-copy"><strong>{task.topic}</strong><small><span className="wb-channel-label">{channelLabel(task.channel)}</span><span>{WORKBENCH_STATUS[task.status]}</span></small></span><span className="wb-expand-label">详情</span><ChevronDown className="wb-expand-icon" size={16} /></summary><div className="wb-schedule-detail"><p>{task.angle || task.goal || '点开当前任务，查看已保存的内容和下一步。'}</p><button className="wb-link" onClick={() => openTask(task)}>{actionLabel(task)}<ArrowRight size={15} /></button></div></details>)}{!schedule.length && <div className="wb-quiet"><p>{!planKnown ? overview.loading ? '正在读取安排…' : '安排暂时无法读取，请重试。' : planned.length ? '当前计划中的内容已处理完，可以安排下一条。' : '还没有安排内容。先说说想法，或到定位与规划里确定方向。'}</p>{planKnown && !planned.length && <button className="wb-link" onClick={() => openChat()}>说说第一篇想做什么<ArrowRight size={15}/></button>}</div>}{schedule.length > 3 && <button className="wb-show-all" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>{showAll ? '收起安排' : `展开其余 ${schedule.length - 3} 项`}<ChevronDown size={15}/></button>}</div></section><aside className="wb-progress wb-glass"><h3>这一轮，走到哪了</h3><details className="wb-direction"><summary>回看本轮方向<ChevronDown size={14}/></summary><p>{direction || '先一起确定适合你的创作方向。'}</p></details><ul><li>{state.strategy?.confirmedAt ? <Check size={16} /> : <Clock size={16} />}{state.strategy?.confirmedAt ? '定位与方向已确认' : state.strategy ? '方向草案待确认' : '创作方向待梳理'}</li><li><Clock size={16} />{planKnown ? planned.length ? `本轮 ${planned.length} 条内容 · 已发布 ${published} 条` : '尚未安排内容' : '计划进度尚未读取'}</li></ul><button className="wb-link" onClick={() => props.onNavigate('strategy')}>回看定位与规划<ArrowRight size={15} /></button></aside></div>
      <div className="wb-actions"><button className="wb-link" onClick={()=>props.onNavigate('data')}>到数据中心查看作品表现与复盘<ArrowRight size={16}/></button></div>
      {props.active !== false && !conversation && <ActivityFeed key={props.profileId} onNavigate={page => props.onNavigate(page as Parameters<WorkbenchProps['onNavigate']>[0])} />}
      <details className="wb-history"><summary>找回之前的对话</summary>{chat.sessionsLoading ? <p>正在读取对话…</p> : chat.sessionsError ? <button className="wb-link" onClick={() => void chat.loadSessions()}>对话读取失败，点击重试</button> : chat.sessions.length ? chat.sessions.slice(0, 6).map(session => <button className="wb-history-row" key={session.id} disabled={chat.busy} onClick={() => {openChat(); void chat.switchSession(session.id);}}>{session.title || '未命名对话'}<ArrowRight size={15} /></button>) : <p>开始对话后，这里会保留记录。</p>}</details>
    </div>
    <div hidden={!conversation} className="wb-conversation"><button ref={backRef} className="wb-back wb-link" onClick={() => { setConversation(false); props.onClearDirectionDiscussion?.(); }}><ArrowLeft size={16} />查看任务概览</button><WorkbenchConversation {...props} contextTaskId={taskContext} active={props.active !== false && conversation} tasks={data?.bundle?.tasks ?? props.tasks} /></div>
  </>;
}
