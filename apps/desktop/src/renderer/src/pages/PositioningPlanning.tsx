import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, MessageSquare } from 'lucide-react';
import { hasRealProfile, planningRequest } from '@gravity/core';
import type { DiagnosisIssue, PlanTask } from '@gravity/core';
import type { Page } from '@/components/layout/nav-data';
import { useWorkbenchState } from '@/components/workbench/useWorkbenchState';
import { useChat } from '@/components/chat/ChatProvider';
import ChatPanel from '@/components/chat/ChatPanel';
import LoadErrorBar from '@/components/LoadErrorBar';
import { Button } from '@/components/ui/button';
import GrowthStrategy from './GrowthStrategy';
import DirectionEditor from './DirectionEditor';
import ProductDiagnosis from './ProductDiagnosis';
import { currentPlanningStep, type PlanningStep } from './planning-state';
import './positioning-planning.css';
import { planningConversationExcerpt } from '@/components/plan/planningConversation';

interface Props {
  page: 'diagnosis' | 'strategy';
  tasks: PlanTask[] | null;
  onNavigate: (page: Page, issue?: DiagnosisIssue | null) => void;
  onOpenSettings: () => void;
  onViewTasks: () => void;
  onDiscussDirection: () => void;
}

/** 同一工作空间使用同一份会话和业务状态；父组件按 profileId 重建本页。 */
export default function PositioningPlanning({ page, tasks, onNavigate, onOpenSettings, onDiscussDirection, onViewTasks }: Props) {
  const { state, error, refresh } = useWorkbenchState();
  const chat = useChat();
  const [selected, setSelected] = useState<PlanningStep | null>(page === 'diagnosis' ? 'analysis' : null);
  const [conversation, setConversation] = useState(false);
  const [details, setDetails] = useState(false);
  const [stale, setStale] = useState(false);
  const [openingPlan, setOpeningPlan] = useState(false);
  const [planError, setPlanError] = useState('');
  const planOpening = useRef(false);
  useEffect(() => {
    let cancelled = false;
    setStale(false);
    if (state?.strategy) void window.gravity.workbench.staleInfo().then(info => { if (!cancelled) setStale(info.strategy.stale); }).catch(() => {});
    return () => { cancelled = true; };
  }, [state]);
  if (!state) return <div className="p-6">{error
    ? <LoadErrorBar message={error} onRetry={() => void refresh()} />
    : <p role="status">正在读取定位与规划…</p>}</div>;
  const personal = (state.profile?.kind ?? state.line) === 'personal';
  const line = personal ? 'personal' : 'product';
  const current = currentPlanningStep(state);
  const step = selected ?? current;
  const steps: { id: PlanningStep; label: string }[] = [
    { id: 'profile', label: '了解情况' },
    { id: 'analysis', label: personal ? '选择赛道' : '看清问题' },
    { id: 'direction', label: '确认方向' },
    { id: 'plan', label: '安排内容' },
  ];
  const profile = state.profile;
  const ready = hasRealProfile(profile);
  const strategy = state.strategy;
  const recs = state.diagnosis?.trackRecommendations ?? [];
  const canDiscuss = !!state.line;
  const completed: Record<PlanningStep, boolean> = { profile: ready, analysis: personal ? strategy?.kind === 'personal' : !!state.diagnosis, direction: !!strategy?.confirmedAt, plan: !!tasks?.length };
  const disabled = chat.busy || !!error || state.recomputeStatus?.status === 'running';
  const openPlan = async () => {
    if (disabled || !strategy?.confirmedAt || !profile || planOpening.current) return;
    planOpening.current = true; setOpeningPlan(true); setPlanError('');
    try {
      await window.gravity.workbench.recomputePlan({profileId: profile.id, instructions: planningConversationExcerpt(chat.items)});
    } catch (error) { setPlanError(error instanceof Error ? error.message : '暂时无法打开创建计划，请重试'); }
    finally { planOpening.current = false; setOpeningPlan(false); }
  };
  const planFailure = planError || (state.recomputeStatus?.kind === 'plan' && state.recomputeStatus.status === 'error' ? state.recomputeStatus.error : '');
  const createPlanButton = <Button variant={tasks?.length ? 'outline' : 'default'} disabled={disabled || openingPlan} onClick={() => void openPlan()}>{openingPlan ? '正在打开创建计划…' : state.recomputeStatus?.kind === 'plan' && state.recomputeStatus.status === 'running' ? '正在整理已聊定的安排…' : '创建计划'}</Button>;
  const send = (text: string, attachments: Parameters<typeof chat.send>[1] = []) => {
    if (disabled) return;
    setConversation(true);
    chat.send(text, attachments, { page: step === 'analysis' && !personal ? 'diagnosis' : 'strategy' });
  };
  const start = (action: Parameters<typeof planningRequest>[1], track?: string) => send(planningRequest(line, action, track));
  const choose = (next: PlanningStep) => { setSelected(next); setDetails(false); setConversation(false); };
  const profileSummary = ready
    ? profile.kind === 'product' ? profile.problem : profile.interests || profile.strengths
    : '';
  const headings: Record<PlanningStep, string> = {
    profile: ready ? `先认识${state.profile!.name}` : personal ? '从你喜欢、擅长的事聊起' : '先聊聊，你的产品帮人解决什么事',
    analysis: personal ? '哪一个方向，让你愿意持续做下去？' : state.diagnosis ? '先解决最影响推广的一个问题' : '看看现在最值得先改善什么',
    direction: strategy ? '这个方向，符合你的想法吗？' : '把想法整理成一个清楚的方向',
    plan: strategy?.confirmedAt ? '方向确定了，接下来做什么？' : '先把方向说清楚，再安排内容',
  };
  const nextButton = (label: string, next: PlanningStep) => <Button onClick={() => choose(next)}>{label}<ArrowRight size={16} /></Button>;

  return <div className="gravity-planning-page">
    <header className="gravity-planning-heading"><div><h1>定位与规划</h1><p>{personal ? '从适合你的方向开始，慢慢找到自己的表达。' : '一起弄清楚为谁解决什么问题，再决定怎么推广。'}</p></div><span>{personal ? '个人起号' : '产品推广'}</span></header>
    {error && <LoadErrorBar message={error} onRetry={() => void refresh()} />}
    {stale && <div className="gravity-planning-stale" role="status"><p>资料已有更新，当前方向可能需要重新核对。</p><Button variant="outline" onClick={() => {setSelected('direction');setDetails(true);}}>查看方向与更新原因</Button></div>}
    <nav className="gravity-planning-steps" aria-label="定位与规划步骤">
      {steps.map((item, index) => <button type="button" key={item.id} aria-current={step === item.id ? 'step' : undefined} onClick={() => choose(item.id)}>
        <span className="gravity-planning-step-number" aria-hidden>{completed[item.id] ? <Check size={16} /> : index + 1}</span>
        <span>{item.label}<small>{item.id === current ? '当前进度' : completed[item.id] ? '可回看' : '接下来'}</small></span>
      </button>)}
    </nav>
    <section className="gravity-planning-focus" aria-label={steps.find(s => s.id === step)!.label}>
      <h2>{headings[step]}</h2>
      {step === 'profile' && <>
        <p>{profileSummary || (personal ? '不用先想好账号定位。说说平时喜欢做什么，或别人经常找你帮什么忙，就可以开始。' : '不用准备完整介绍。比如：谁会用它，原来有什么麻烦，用了之后有什么变化。')}</p>
        {ready && <dl className="gravity-planning-facts"><div><dt>{personal ? '已有优势' : '希望帮助的人'}</dt><dd>{profile.kind === 'personal' ? profile.strengths || '可以在讨论中补充' : profile.targetUsers || '可以在讨论中补充'}</dd></div><div><dt>{personal ? '可以投入的时间' : '与其他选择的区别'}</dt><dd>{profile.kind === 'personal' ? (profile.timeBudgetHoursPerWeek == null ? '可以在讨论中补充' : `${profile.timeBudgetHoursPerWeek} 小时 / 周`) : profile.differentiation || '可以在讨论中补充'}</dd></div></dl>}
        <div className="gravity-planning-actions">{!canDiscuss ? <Button onClick={() => onNavigate('chat')}>先选择创作类型</Button> : <Button disabled={disabled} variant={ready ? 'outline' : 'default'} onClick={() => start('profile')}>{ready ? '聊聊需要补充的地方' : '开始聊聊'}</Button>}{ready && nextButton(personal ? '看看适合的方向' : '继续看产品诊断', 'analysis')}</div>
      </>}
      {step === 'analysis' && <>
        {!ready ? <><p>先了解你的实际情况，建议才有依据。</p>{nextButton('先聊聊你的情况', 'profile')}</> : <>
          <p>{state.diagnosis?.summary || (personal ? '结合你的兴趣、经历和可用时间，给出几个可以比较的方向。' : '结合已保存的产品资料，找出影响别人理解和选择产品的地方。')}</p>
          {personal && recs.length > 0 && <div className="gravity-planning-tracks">{recs.map((rec, i) => <article key={rec.trackId || `${rec.trackName}-${i}`}><h3>{rec.trackName}</h3><p>{rec.reason}</p>{rec.risks && <p className="text-muted-foreground">需要考虑：{rec.risks}</p>}<Button disabled={disabled} variant="outline" onClick={() => start('direction', rec.trackName)}>选这个方向，生成定位草案</Button></article>)}</div>}
          {!personal && !!state.diagnosis?.issues.length && <ul className="gravity-planning-issues">{[...state.diagnosis.issues].sort((a,b) => ['high','medium','low'].indexOf(a.severity)-['high','medium','low'].indexOf(b.severity)).slice(0,2).map((issue,i) => <li key={i}><strong>{issue.detail}</strong>{issue.suggestion && <p>{issue.suggestion}</p>}</li>)}</ul>}
          <div className="gravity-planning-actions">{!state.diagnosis ? <Button disabled={disabled} onClick={() => start('analysis')}>{personal ? '帮我推荐几个方向' : '生成产品诊断'}</Button> : <>{(!personal || strategy) && nextButton('继续确认方向','direction')}<Button disabled={disabled} variant="outline" onClick={() => start('discuss')}>先聊聊这些建议</Button>{!personal && <Button variant="ghost" aria-expanded={details} onClick={() => setDetails(!details)}>查看完整诊断<ChevronDown size={16}/></Button>}</>}</div>
        </>}
      </>}
      {step === 'direction' && <>
        {!ready ? <><p>先了解你的实际情况，再一起确定方向。</p>{nextButton('先聊聊你的情况','profile')}</> : strategy ? <>
          <DirectionEditor key={strategy.id} strategy={strategy} disabled={disabled} details={details} onDetails={() => setDetails(!details)} onDiscuss={onDiscussDirection} onContinue={() => choose('plan')} />
        </> : <>
          <p>{personal ? '先选一个愿意持续做的赛道，再整理账号面向谁、主要聊什么，以及和其他账号有什么不同。' : '把诊断里的发现变成可执行的推广方向：面向谁、重点讲什么、先在哪发布。'}</p>
          <div className="gravity-planning-actions">{personal ? nextButton('先选择一个赛道','analysis') : state.diagnosis ? <Button disabled={disabled} onClick={() => start('direction')}>生成推广方向</Button> : nextButton('先看看产品诊断','analysis')}</div>
        </>}
      </>}
      {step === 'plan' && <>
        {strategy?.confirmedAt ? <><p>{tasks === null ? '可以查看已有安排，或者一起讨论下一批内容。' : tasks.length ? `已有 ${tasks.length} 条内容任务。继续执行，也可以先讨论如何调整节奏。` : '先确定第一批想讲什么，以及你能投入多少时间，再安排具体任务。'}</p><div className="gravity-planning-actions">{!!tasks?.length && <Button onClick={onViewTasks}>查看任务<ArrowRight size={16}/></Button>}{!conversation && createPlanButton}<Button disabled={disabled} variant="outline" onClick={() => start('plan')}>一起商量内容安排</Button>{!tasks?.length && <Button variant="outline" onClick={() => onNavigate('calendar')}>查看内容日历<ArrowRight size={16}/></Button>}</div></> : <><p>核对并确认推广或账号方向后，再决定要做哪些内容。</p>{nextButton('回到方向确认','direction')}</>}
      </>}
      {step === 'plan' && planFailure && <p role="alert" className="text-destructive">{planFailure}</p>}
    </section>
    {conversation && <section className="gravity-planning-conversation" aria-label="定位与规划对话"><header><h2><MessageSquare size={19}/>一起聊清楚</h2><Button variant="ghost" onClick={() => setConversation(false)}>收起对话</Button></header><div className="gravity-planning-chat-body"><ChatPanel guided composerActions={step === 'plan' && strategy?.confirmedAt ? <div className="mb-3 space-y-2" aria-label="创建内容计划"><div className="flex flex-wrap items-center gap-3">{createPlanButton}<Button variant="outline" onClick={() => onNavigate('calendar')}>查看内容日历<ArrowRight size={16}/></Button></div><p className="text-xs text-muted-foreground">根据已聊定的安排预填，核对后再生成。{tasks?.length ? '确认生成会更新当前计划。' : ''}</p>{planFailure && <p role="alert" className="text-sm text-destructive">{planFailure}</p>}</div> : undefined} items={chat.items} streaming={chat.streaming} busy={chat.busy} mockMode={state.providerName === 'mock'} profileId={state.profile?.id ?? null} profileKind={state.profile?.kind ?? null} usedTokens={chat.usedTokens} error={chat.error} onRetry={chat.retry} onRegenerate={chat.regenerate} sessions={chat.sessions} sessionsLoading={chat.sessionsLoading} sessionsError={chat.sessionsError} onReloadSessions={chat.loadSessions} currentSessionId={chat.currentSessionId} onSwitchSession={chat.switchSession} onDeleteSession={chat.deleteSession} onNewSession={() => void chat.newSession()} onSend={send} onCancel={chat.cancel} onOpenSettings={onOpenSettings}/></div></section>}
    {!conversation && canDiscuss && <button className="gravity-planning-resume" type="button" onClick={() => setConversation(true)}><MessageSquare size={17}/>打开规划对话{chat.busy ? ' · 正在回复' : ''}<ArrowRight size={16}/></button>}
    {details && step === 'analysis' && !personal && <section className="gravity-planning-detail" aria-label="完整产品诊断"><ProductDiagnosis embedded onNavigate={(target, issue) => { if (target === 'chat' && !issue) setConversation(true); else onNavigate(target, issue); }}/></section>}
    {details && step === 'direction' && strategy && <section className="gravity-planning-detail" aria-label="完整定位方向"><GrowthStrategy embedded sessionId={chat.currentSessionId} onNavigate={() => setConversation(true)} chatBusy={chat.busy} onStart={send}/></section>}
  </div>;
}
