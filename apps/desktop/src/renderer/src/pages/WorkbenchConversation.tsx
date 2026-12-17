import DirectionAdjustment from '@/components/workbench/DirectionAdjustment';
import WorkbenchGuide from '@/components/workbench/WorkbenchGuide';
import AccountTaskForm from '@/components/workbench/AccountTaskForm';
import AccountCoachPanel, {type AccountStartSeed} from '@/components/workbench/AccountCoachPanel';
import TrackChoices from '@/components/workbench/TrackChoices';
import DirectionConfirmBar from '@/components/workbench/DirectionConfirmBar';
import { useWorkbenchGuide } from '@/components/workbench/useWorkbenchGuide';
import { useWorkshopMemory } from '@/components/content/workspace/tasks/useWorkshopMemory';
import { STRATEGY_CONFIRMED_CONTINUATION, guideTask, type GuideAction, type GuidePage } from '@gravity/core';
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, PanelRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DiagnosisIssue, Line, ProductProfile, PlanTask } from "@gravity/core";
import ChatPanel from "@/components/chat/ChatPanel";
import ChatMemoryPanel from "@/components/chat/ChatMemoryPanel";
import type { GuideActionOptions } from "@/components/workbench/useGuideActions";
import { useChat } from "@/components/chat/ChatProvider";
import StatePanel, { type WbState } from "@/components/workbench/StatePanel";
import { useWorkbenchState } from "@/components/workbench/useWorkbenchState";
import { useStrategyConfirmation } from "@/components/workbench/useStrategyConfirmation";
import LoadErrorBar from "@/components/LoadErrorBar";
import Onboarding from "@/pages/Onboarding";

export interface WorkbenchProps {
  directionDiscussion?: { profileId: string; nonce: number } | null;
  onClearDirectionDiscussion?: () => void;
  contextTaskId?: string | null;
  onNavigateTask?: (task: PlanTask) => void;
  embeddedGuide?:boolean;
  active?:boolean;
  /** App 层的统一引导执行入口(docs/50 Phase 1)；独立渲染时可缺省 */
  onGuideNavigate?:(action:GuideAction, options?:GuideActionOptions)=>void|Promise<void>;
  tasks?: PlanTask[] | null;
  onOpenTask?: (taskId:string) => void;
  onOpenSettings: () => void;
  /** 右侧面板摘要卡的详情页入口(诊断/策略/日历) */
  onNavigate: (page: GuidePage) => void;
  /** 首次引导页直达创作画布的轻量出口 */
  onOpenCanvas?: () => void;
  /**
   * 来自诊断页的跳转上下文(Dogfooding 反馈 2026-09-10):
   * - pricing / positioning issue 跳到工作台时,自动开 ProfileCard 编辑态并滚到对应字段
   * - 用户点保存或关闭后,回调 onClearHighlight 让 App.tsx 清掉 highlightedIssue,
   *   避免下次手动进工作台还残留自动开编辑态的副作用。
   *
   * null / undefined = 普通用户主动访问工作台,不做任何自动操作。 */
  highlightedIssue?: DiagnosisIssue | null;
  /** 用户在 ProfileCard 完成编辑(保存 / 取消)或字段聚焦完成后,清掉 App 顶层 highlightedIssue */
  onClearHighlight?: () => void;
}

/**
 * 诊断 issue.area → ProductProfile 字段的映射。
 * 只映射能在 ProfileCard 里直接编辑的字段;其他 area(landing / onboarding / content / other)
 * 也允许跳工作台,但只是普通导航,不会自动开编辑。
 * key 必须存在于 ProductProfile —— 编译时会被 StatePanel 的 ProfileCard 检查。 */
const AREA_TO_PROFILE_FIELD: Partial<Record<DiagnosisIssue["area"], keyof ProductProfile>> = {
  pricing: "pricing",
  positioning: "differentiation",
};

export default function WorkbenchConversation({ directionDiscussion, onClearDirectionDiscussion, contextTaskId, embeddedGuide=false, active=true, onGuideNavigate, tasks, onOpenTask, onOpenSettings, onNavigate, onOpenCanvas, highlightedIssue, onClearHighlight }: WorkbenchProps) {
  // 工作台状态由 WorkbenchStateProvider 统一持有(issue #64),本页不再单独订阅
  const { state: wb, error, refresh: refreshState, apply: setWb } = useWorkbenchState();
  /**
   * 对话状态由 ChatProvider 统一持有(docs/43 §2.3,PR P1)。
   *
   * 搬走之前它全在本页里 —— 而 docs/43 的右侧抽屉是**同一份会话的第二个视图**,
   * 状态留在页面里就必然变成两份会话、两份历史、两个 busy。本页现在只是消费者之一。
   */
  const chat = useChat();
  const [discussingDirection, setDiscussingDirection] = useState(false);
  const [showDirectionAdjustment, setShowDirectionAdjustment] = useState(false);
  const [planError, setPlanError] = useState('');
  const [trackChoiceMade, setTrackChoiceMade] = useState(false);
  const trackChoiceKey = (wb?.diagnosis?.trackRecommendations ?? []).map(item => item.trackId ?? item.trackName).join('|');
  const directionRequested = !!directionDiscussion && directionDiscussion.profileId === wb?.profile?.id;
  useEffect(() => { setDiscussingDirection(false); setShowDirectionAdjustment(false); setPlanError(''); }, [wb?.profile?.id]);
  useEffect(() => { setTrackChoiceMade(false); }, [wb?.profile?.id, trackChoiceKey]);
  useEffect(() => { if (!active || contextTaskId) { setDiscussingDirection(false); setShowDirectionAdjustment(false); } setPlanError(''); }, [active, contextTaskId]);
  useEffect(() => { if (directionRequested) setDiscussingDirection(true); }, [directionDiscussion, directionRequested]);
  const [guidedTask,setGuidedTask]=useWorkshopMemory(`guide-task:${wb?.profile?.id??'onboarding'}`);
  const selectedTask=contextTaskId === undefined ? (guideTask(tasks??[],guidedTask||undefined)?.id??guidedTask) : contextTaskId ?? "";
  const [guidedVariant]=useWorkshopMemory(`task-variant:${selectedTask}`);
  const guidance=useWorkbenchGuide(wb?.profile?.id??null,active&&!!wb,selectedTask||undefined,guidedVariant||undefined);
  const [answeredStep,setAnsweredStep]=useState('');
  const [accountForm,setAccountForm]=useState(false);
  const [accountSeed,setAccountSeed]=useState<AccountStartSeed|undefined>();
  useEffect(()=>{setAccountForm(false);setAccountSeed(undefined);},[wb?.profile?.id]);
  const stepKey=JSON.stringify([wb?.profile?.id,chat.currentSessionId,guidance.guide?.stage,guidance.guide?.taskId,guidance.guide?.variantId]);
  const profileRef=useRef(wb?.profile?.id);profileRef.current=wb?.profile?.id;
  const sendGuided=(text:string,attachments:Parameters<typeof chat.send>[1]=[])=>{
    if (chat.busy || error) return;
    if (directionRequested || discussingDirection) {
      setDiscussingDirection(true);
      chat.send(text, attachments, {page: 'strategy'});
      onClearDirectionDiscussion?.();
      return;
    }
    setAnsweredStep(stepKey);
    chat.send(text,attachments,{page:'chat',...(contextTaskId !== null && guidance.guide?.taskId?{selection:{kind:'task' as const,id:guidance.guide.taskId,label:guidance.guide.topic??'',...(guidance.guide.variantId?{variantId:guidance.guide.variantId}:{})}}:{})});
  };
  /** 计划 / 方向核对 / 跳转统一交给 App 的 dispatcher；这里只保留对话页的上下文参数。 */
  async function guideAction(action:GuideAction){
    if(action.kind==='chat'){
      setAnsweredStep(stepKey);
      try{
        if(onGuideNavigate){
          await onGuideNavigate(action,{
            chatPage: directionRequested ? 'strategy' : 'chat',
            ...(contextTaskId !== null && guidance.guide?.taskId ? {selection:{kind:'task' as const,id:guidance.guide.taskId,label:guidance.guide.topic??'',...(guidance.guide.variantId?{variantId:guidance.guide.variantId}:{})}} : {}),
          });
        }else sendGuided(action.message);
      }catch(cause){setPlanError(cause instanceof Error?cause.message:'下一步未完成，请重试');}
      return;
    }
    if(!onGuideNavigate){
      // 单测 / 独立渲染没有 App dispatcher 时的最小回退；真实入口只有 dispatcher 一条链路
      if(action.kind==='confirm-strategy'){await confirmation.confirm(action.strategyId);return;}
      if(action.kind==='navigate'){if(action.taskId&&onOpenTask)onOpenTask(action.taskId);else onNavigate(action.page);return;}
      setPlanError(action.kind==='plan'?'计划入口需要在工作台中打开':'方向核对入口需要在工作台中打开');
      return;
    }
    setPlanError('');
    try{await onGuideNavigate(action);}
    catch(cause){setPlanError(cause instanceof Error?cause.message.replace(/^Error invoking remote method '[^']+': (Error: )?/,''):'下一步未完成，请重试');}
  }

  const confirmation = useStrategyConfirmation({
    profileId: wb?.profile?.id, sessionId: chat.currentSessionId, busy: chat.busy || !!error,
    active, apply: setWb,
    onConfirmed: () => {
      sendGuided(STRATEGY_CONFIRMED_CONTINUATION);
      void guidance.refresh();
    },
  });
  async function handleSelectLine(line: Line) {
    await chat.startLine(line);
    await refreshState();
  }

  async function handleReset() {
    await window.gravity.workbench.reset();
    chat.resetView();
    await refreshState();
  }

  /**
   * 派生:当前 highlightedIssue 对应到 ProductProfile 的哪个字段?
   * - 有 issue 且 area 在映射表里 → 那个字段(用于自动开编辑 + 滚动)
   * - 其他情况(null)→ ProfileCard 不动,行为跟普通进入工作台一致
   *
   * useMemo 仅作形式(计算廉价);真正依赖是 highlightedIssue 变化时
   * ProfileCard 会拿到新 editField 并触发 useEffect 滚动 + 高亮。 */
  const editField = useMemo(
    () => (highlightedIssue ? AREA_TO_PROFILE_FIELD[highlightedIssue.area] ?? null : null),
    [highlightedIssue],
  );

  const [contextOpen, setContextOpen] = useState(false);
  const contextButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { setContextOpen(!!editField); }, [editField, wb?.profile?.id]);
  useEffect(() => {
    if (!contextOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setContextOpen(false);
      contextButton.current?.focus();
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [contextOpen]);

  if (!wb) {
    return error
      ? <div className="p-6"><LoadErrorBar message={error} onRetry={() => void refreshState()} /></div>
      : <div className="p-6 text-sm text-muted-foreground" role="status">工作台加载中…</div>;
  }

  if (!wb.line) {
    return (
      <>
        {error && <div className="p-3"><LoadErrorBar message={error} onRetry={() => void refreshState()} /></div>}
        <Onboarding onSelect={handleSelectLine} onOpenCanvas={onOpenCanvas} />
      </>
    );
  }

  const planRunning = wb.recomputeStatus?.kind === 'plan' && wb.recomputeStatus.status === 'running';
  const planFailure = planError || (wb.recomputeStatus?.kind === 'plan' && wb.recomputeStatus.status === 'error' ? wb.recomputeStatus.error : '');
  const assistantAskedConfirm = [...chat.items].some(item => item.kind === 'assistant' && item.content.includes('确认这个方向'));
  const showDirectionConfirm = !wb.strategy?.confirmedAt && (!!wb.strategy || trackChoiceMade || assistantAskedConfirm);
  const directionConfirmBar = showDirectionConfirm
    ? <DirectionConfirmBar busy={chat.busy || !!error} onSend={text => void guideAction({ kind: 'chat', label: '确认这个方向', message: text })} />
    : undefined;
  const trackChoices = !showDirectionConfirm && wb.profile?.kind === 'personal' && !wb.strategy && !trackChoiceMade && (wb.diagnosis?.trackRecommendations?.length ?? 0) > 0
    ? <TrackChoices
        recommendations={wb.diagnosis!.trackRecommendations!}
        disabled={chat.busy || !!error}
        onSelect={recommendation => {
          setTrackChoiceMade(true);
          void guideAction({
            kind: 'chat',
            label: `先试「${recommendation.trackName}」`,
            message: `我选定赛道「${recommendation.trackName}」${recommendation.trackId ? `（id:${recommendation.trackId}）` : ''}，请生成账号定位方案，并说明我下一步怎么核对。`,
          });
        }}
        onNone={() => {
          setTrackChoiceMade(true);
          void guideAction({
            kind: 'chat',
            label: '都不太合适',
            message: '这几个方向都不太合适，请先问我几个问题，帮我重新判断适合的赛道。',
          });
        }}
      />
    : undefined;

  return (
    <div className="gravity-chat-page gravity-chat-guided">
      <div className="gravity-chat-heading">
        <div><h1>创作对话</h1></div>
        <div className="gravity-chat-heading-actions">
          <Button variant="outline" disabled={chat.busy} onClick={()=>onNavigate('topics')}>找选题</Button>
          {guidance.guide?.actions[0] && <Button disabled={chat.busy || confirmation.pending || guidance.loading || planRunning} onClick={() => void guideAction(guidance.guide!.actions[0])}>下一步：{guidance.guide.actions[0].label}<ArrowRight size={17}/></Button>}
        </div>
      </div>
      {(directionRequested || showDirectionAdjustment) && <DirectionAdjustment line={wb.line} disabled={chat.busy || !!error} onSend={sendGuided} onClose={() => { setShowDirectionAdjustment(false); setDiscussingDirection(false); onClearDirectionDiscussion?.(); }} />}
      <details className="gravity-chat-guidance-disclosure">
        <summary>查看当前进度与下一步建议</summary>
      {wb.profile?.kind==='personal'&&!accountForm&&<AccountCoachPanel key={wb.profile.id} profile={wb.profile} disabled={chat.busy} hasTask={!!tasks?.some(t=>t.status!=='skipped')} taskStage={guidance.guide?.stage} onNavigate={page=>{const action=guidance.guide?.actions.find(a=>a.kind==='navigate'&&((page==='review'&&['review','calendar'].includes(a.page))||(page==='workshop'&&a.page==='workshop')));if(action)return guideAction(action);return onNavigate(page);}} onOpenSettings={onOpenSettings} onStart={seed=>{setAccountSeed(seed);setAccountForm(true);}}/>}
      {accountForm&&wb.profile?.kind==='personal'&&<AccountTaskForm key={wb.profile.id+':'+(guidance.guide?.stage==='published'?guidance.guide.taskId:'new')+':'+(accountSeed?.ideaSourceId??accountSeed?.suggestion?.title??'')} profile={wb.profile} profileId={wb.profile.id} guidance={guidance.guide?.accountGuidance} sourceTaskId={!accountSeed&&guidance.guide?.stage==='published'?guidance.guide.taskId:undefined} sourceTopic={!accountSeed&&guidance.guide?.stage==='published'?guidance.guide.topic:undefined} observation={accountSeed?.observation??guidance.guide?.reflection} suggestion={accountSeed?.suggestion} ideaSourceId={accountSeed?.ideaSourceId} disabled={chat.busy} onOpenSettings={onOpenSettings} onCancel={()=>setAccountForm(false)} onCreated={async(result,platform)=>{
        if(profileRef.current!==result.profileId)return;
        setGuidedTask(result.taskId);setAccountForm(false);await refreshState();
        if(profileRef.current!==result.profileId)return;
        await guideAction({kind:'navigate',label:'为这条找参考',page:'workshop',taskId:result.taskId,creativeKind:platform==='douyin'?'video':'image'});
      }}/>}
      {!accountForm&&(wb.profile?.kind==='personal'?<details className="account-current-progress"><summary>查看当前作品进度与其他操作</summary><WorkbenchGuide embedded={embeddedGuide} compact key={stepKey} showQuestion={answeredStep!==stepKey} guide={guidance.guide} error={guidance.error} loading={guidance.loading} busy={chat.busy || confirmation.pending || planRunning} tasks={tasks??[]} onRetry={()=>void guidance.refresh()} onAction={guideAction} onSelectTask={setGuidedTask}/></details>:<WorkbenchGuide embedded={embeddedGuide} compact key={stepKey} showQuestion={answeredStep!==stepKey} guide={guidance.guide} error={guidance.error} loading={guidance.loading} busy={chat.busy || confirmation.pending || planRunning} tasks={tasks??[]} onRetry={()=>void guidance.refresh()} onAction={guideAction} onSelectTask={setGuidedTask}/>)}
      </details>
      {confirmation.error && <p role="alert" className="px-3 py-2 text-sm text-destructive">{confirmation.error}</p>}
      {planFailure && <p role="alert" className="px-3 py-2 text-sm text-destructive">{planFailure}</p>}
      {error && <div className="shrink-0 p-3"><LoadErrorBar message={error} onRetry={() => void refreshState()} /></div>}
      <div className="gravity-chat-workspace flex min-h-0 flex-1 overflow-hidden">
        <div className="gravity-chat-conversation min-w-0 flex-1">
          <ChatPanel
            headerActions={<>
              <ChatMemoryPanel sessionId={chat.currentSessionId} busy={chat.busy} onChanged={chat.reload} compact />
              <button ref={contextButton} type="button" className="chat-context-toggle" aria-expanded={contextOpen}
                aria-controls="chat-context" onClick={() => setContextOpen(open => !open)}>
                <PanelRight size={15}/>对话背景
              </button>
            </>}
            composerActions={directionConfirmBar || trackChoices ? <>{directionConfirmBar}{trackChoices}</> : undefined}
            guided
            items={chat.items}
            streaming={chat.streaming}
            busy={chat.busy}
            mockMode={wb.providerName === "mock"}
            profileId={wb.profile?.id ?? null}
            profileKind={wb.profile?.kind ?? null}
            usedTokens={chat.usedTokens}
            error={chat.error}
            onRetry={chat.retry}
            onRegenerate={chat.regenerate}
            sessions={chat.sessions}
            sessionsLoading={chat.sessionsLoading}
            sessionsError={chat.sessionsError}
            onReloadSessions={chat.loadSessions}
            currentSessionId={chat.currentSessionId}
            onSwitchSession={id => { setDiscussingDirection(false); setShowDirectionAdjustment(false); setPlanError(''); onClearDirectionDiscussion?.(); return chat.switchSession(id); }}
            onDeleteSession={chat.deleteSession}
            onNewSession={() => { setDiscussingDirection(false); setShowDirectionAdjustment(false); setPlanError(''); onClearDirectionDiscussion?.(); void chat.newSession(); }}
            onSend={sendGuided}
            onCancel={chat.cancel}
            onOpenSettings={onOpenSettings}
          />
        </div>
        {contextOpen && <button type="button" aria-label="收起侧栏" className="chat-context-scrim" onClick={() => setContextOpen(false)} />}
        <div id="chat-context" className="gravity-chat-context-column" data-open={contextOpen}>
          <button type="button" className="chat-context-close" onClick={() => {setContextOpen(false); contextButton.current?.focus();}}>
            <X size={16}/>收起背景
          </button>
          <div className="gravity-chat-context">
          <StatePanel
            state={wb}
            busy={chat.busy || confirmation.pending || planRunning}
            onPreset={chat.send}
            onUpdateProfile={async (fields) => {
              const state = (await window.gravity.workbench.updateProfile(fields)) as WbState;
              setWb(state);
            }}
            onConfirmStrategy={() => confirmation.confirm(wb.strategy?.id)}
            onReset={() => void handleReset()}
            onNavigate={onNavigate}
            onReviewStrategy={() => { if(wb.strategy) void guideAction({kind:'review-strategy',label:'查看并确认方向',strategyId:wb.strategy.id}); }}
            onCreatePlan={() => void guideAction({kind:'plan',label:'创建/定制计划'})}
            planBusy={planRunning}
            planError={planFailure}
            editField={editField}
            onClearEditField={onClearHighlight}
          />
        </div>
        <section className="gravity-recent-conversations"><h2>最近的对话</h2>{chat.sessionsLoading ? <p className="text-xs text-muted-foreground">正在读取对话…</p> : chat.sessionsError ? <button onClick={() => void chat.loadSessions()}>读取失败，点击重试</button> : chat.sessions.length ? chat.sessions.slice(0,6).map(session => <button key={session.id} disabled={chat.busy} aria-current={chat.currentSessionId===session.id?'true':undefined} onClick={() => { setDiscussingDirection(false); setShowDirectionAdjustment(false); setPlanError(''); onClearDirectionDiscussion?.(); void chat.switchSession(session.id); }}><span>{session.title || "未命名对话"}</span><ArrowRight size={16}/></button>) : <p className="text-xs text-muted-foreground">开始对话后，会在这里保留记录。</p>}</section>
        </div>
      </div>
      <footer className="gravity-workspace-footer"><span>GRAVITY / 创作工作空间</span><span>想法在这里，成为下一件作品。</span></footer>
    </div>
  );
}
