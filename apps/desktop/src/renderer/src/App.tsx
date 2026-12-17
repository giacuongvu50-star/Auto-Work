import WebsiteAssets from '@/components/WebsiteAssets';
import { alertDialog } from '@/lib/uiDialog';
import { latestTaskCanvas, taskBrief, taskCanvasDefaults } from '@/lib/taskCanvas';
import { readTaskVariant } from '@/components/content/workspace/tasks/useWorkshopMemory';
import type { CanvasTaskSeedRequest } from '@/pages/CanvasPage';
import type { GeneratedContent } from '@gravity/core';
import CreationTools, { CreationToolPage, creationChoices, type CreationMode } from './components/creative-workspace/CreationTools';
import { usePlanCreatedNavigation } from './components/plan/usePlanCreatedNavigation';
import BrowserWorkspace from './components/browser/BrowserWorkspace';
import WorkspaceJourney from "@/components/workbench/WorkspaceJourney";
import { useWorkshopMemory } from "@/components/content/workspace/tasks/useWorkshopMemory";
import PlanPreferencesDialog from "@/components/plan/PlanPreferencesDialog";
import { ContentHandoffNavigation, ContentHandoffStrategyNavigation } from '@/components/chat/ContentHandoffCard';
import { ProductionActivityProvider } from '@/components/workbench/ProductionActivity';
import { useWorkspaceScroll } from "@/components/workbench/useWorkspaceScroll";
import { useGuideActions } from "@/components/workbench/useGuideActions";
import { rememberTaskNavigation, type TaskWorkspaceStage } from "@/components/workbench/taskNavigation";
import MediaJobActivity from "@/components/workbench/MediaJobActivity";
import { MaterialImageNavigation } from "@/components/content/images/MaterialImageNavigation";
import type { MaterialImageRequest } from "@/components/content/images/MaterialImageCreation";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { CHANNEL_LABELS, hasRealProfile, type CanvasSummary, type DiagnosisIssue, type Line, type PlanTask } from "@gravity/core";
import { useWorkspacePlan } from "@/components/layout/useWorkspacePlan";
import { isCanvasContentApproved, REVIEW_CHANGED_EVENT } from "@/lib/canvasReviewState";
import { AlertTriangle, ChevronDown, ChevronUp, Compass, X } from "lucide-react";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import { cn } from "@/lib/utils";
import { useFollowupBanner } from "@/components/comments/useFollowupBanner";
import HighlightedIssueBanner from "@/components/diagnosis/HighlightedIssueBanner";
import RecomputeIndicator from "@/components/workbench/RecomputeIndicator";
import { useWorkbenchState, WorkbenchStateProvider } from "@/components/workbench/useWorkbenchState";
import { ChatProvider, useChat } from "@/components/chat/ChatProvider";
import ChatDrawer from "@/components/chat/ChatDrawer";
import { useViewContext, ViewContextProvider } from "@/components/chat/ViewContextProvider";
import CommandPalette, { type FlatResult, type PaletteCanvasItem, type PaletteTaskItem } from "@/components/layout/CommandPalette";
import UpdateBanner from "@/components/layout/UpdateBanner";
import AccountHealthBanner from "@/components/layout/AccountHealthBanner";
import GlobalDialogHost from "@/components/ui/GlobalDialogHost";
import { PageErrorBoundary } from "@/components/PageErrorBoundary";
import ThemeToggle from "@/components/layout/ThemeToggle";
import WindowControls from "@/components/layout/WindowControls";
import Sidebar, { type Page } from "@/components/layout/Sidebar";
import { QUICK_ACTIONS, QUICK_NAV, SIDEBAR_GROUPS } from "@/components/layout/nav-data";
import type { PublishJumpContext, PublishJumpPage } from "@/pages/AutoPublish";
import RetainedView from "@/components/layout/RetainedView";
import Login from "@/pages/Login";
import Onboarding from "@/pages/Onboarding";
import Workbench from "@/pages/Workbench";

const ForgotPassword = lazy(() => import("@/pages/ForgotPassword"));
const ResetSent = lazy(() => import("@/pages/ResetSent"));
const Settings = lazy(() => import("@/pages/Settings"));
const Signup = lazy(() => import("@/pages/Signup"));
const Welcome = lazy(() => import("@/pages/Welcome"));
const AssetLibrary = lazy(() => import("@/pages/AssetLibrary"));
const AccountsCenter = lazy(() => import("@/pages/AccountsCenter"));
const CalendarPage = lazy(() => import("@/pages/CalendarPage"));
const CanvasPage = lazy(() => import("@/pages/CanvasPage"));
const CommentsCenter = lazy(() => import("@/pages/CommentsCenter"));
const ContentWorkshop = lazy(() => import("@/pages/ContentWorkshop"));
const DataCenterModule = lazy(() => import("@/pages/DataCenterModule"));
const PositioningPlanning = lazy(() => import("@/pages/PositioningPlanning"));
const PublishQueue = lazy(() => import("@/pages/PublishQueue"));
const AutoPublish = lazy(() => import("@/pages/AutoPublish"));
const ReviewCenter = lazy(() => import("@/pages/ReviewCenter"));
const Subscription = lazy(() => import("@/pages/Subscription"));
const TopicDiscovery = lazy(() => import("@/pages/TopicDiscovery"));

type Surface = "welcome" | "login" | "signup" | "forgot" | "reset-sent" | "onboarding" | "app";

export default function App() {
  const [surface, setSurface] = useState<Surface | null>(null);
  const [recoveryEmail,setRecoveryEmail]=useState("");
  const [sessionError, setSessionError] = useState(false);
  const aliveRef = useRef(true);

  // 启动时检测会话:有效直进工作台,无效直接进登录页。
  // 不再先落营销欢迎页 —— 打开软件就是要登录/注册,不该先让用户穿过一屏介绍再找按钮
  // (欢迎页仍可从登录页返回键进入,营销内容不丢)。
  // 注:dev 冷启动时 preload 桥偶发晚于首帧就绪(见 electron-vite 启动竞态),未就绪则轮询等待。
  const check = (): boolean => {
    if (!window.gravity?.auth) return false;
    void window.gravity.auth
      .session()
      .then((s) => {
        if (!aliveRef.current) return;
        setSessionError(false);
        setSurface(s.email ? "app" : "login");
      })
      .catch(() => {
        // IPC reject 的两种来源:① 主进程 storage 抛错(未初始化 / db 损坏或被占用);
        // ② **服务端不可达** —— apiMode 下 resolveSession 会拿令牌去探服务端,探不通就 reject。
        //
        // 兜底进**登录页**,不是营销欢迎页:打开软件就是要登录/注册(见上面 check() 的注释),
        // 而出错时更该给登录入口 —— 落到营销页等于让用户先穿一屏产品介绍再自己找按钮。
        // 2026-09-22 用户反馈:服务端停了以后界面停在官网页,不知道往哪走。
        if (!aliveRef.current) return;
        setSessionError(true);
        setSurface("login");
      });
    return true;
  };

  useEffect(() => {
    aliveRef.current = true;
    if (check()) return;
    const timer = setInterval(() => {
      if (check()) clearInterval(timer);
    }, 100);
    return () => {
      aliveRef.current = false;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 会话读取失败后的重试入口 —— 整页刷新。
  * 不用 setSessionError + 异步重试(同一会错误短暂消失又出现,用户看到闪烁),
  * 直接 window.location.reload() 让 Electron 主进程与 preload 桥重新初始化。
  * 刷新后:若一切正常,自然进 app;若新错误,新一次 setSessionError(true) 触发,文案重新出现。 */
  function retrySession() {
    window.location.reload();
  }

  if (!surface) return <><WindowControls floating /><StartupProgress onRetry={retrySession}/></>;

  if (surface === "welcome") {
    return (
      <>
        <WindowControls floating />
        <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">加载中…</div>}>
          <Welcome
            onLogin={() => setSurface("login")}
            onSignup={() => setSurface("signup")}
          />
        </Suspense>
      </>
    );
  }

  if (surface === "login") {
    return (
      <>
        <WindowControls floating />
        <Login
          onBack={() => setSurface("welcome")}
          onSignup={() => setSurface("signup")}
          onForgot={() => setSurface("forgot")}
          onSuccess={() => setSurface("app")}
          sessionError={sessionError}
          onRetrySession={retrySession}
        />
      </>
    );
  }

  if (surface === "signup") {
    return (
      <>
        <WindowControls floating />
        <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">加载中…</div>}>
          <Signup
            onBack={() => setSurface("welcome")}
            onLogin={() => setSurface("login")}
            onSuccess={async () => {
              // 老用户(库中已有档案)注册后直进工作台,不重走新手引导,避免 startLine 清档
              try {
                const state = (await window.gravity.workbench.state()) as { profile?: unknown };
                setSurface(state.profile ? "app" : "onboarding");
              } catch {
                // 读取工作台状态失败:抛给表单层展示错误,不静默卡死在注册页
                throw new Error("会话已创建,但读取工作台状态失败,请重试");
              }
            }}
          />
        </Suspense>
      </>
    );
  }

  if (surface === "forgot") {
    return (
      <>
        <WindowControls floating />
        <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">加载中…</div>}>
          <ForgotPassword onBack={() => setSurface("login")} onSent={(email) => {setRecoveryEmail(email);setSurface("reset-sent");}} />
        </Suspense>
      </>
    );
  }

  if (surface === "reset-sent") {
    return (
      <>
        <WindowControls floating />
        <Suspense fallback={<div className="p-6 text-sm text-muted-foreground">加载中…</div>}>
          <ResetSent onBack={() => setSurface("login")} onResend={() => window.gravity.auth.requestPasswordReset(recoveryEmail)} />
        </Suspense>
      </>
    );
  }

  if (surface === "onboarding") {
    return (
      <div className="h-screen overflow-y-auto bg-background">
        <WindowControls floating />
        <Onboarding
          onSelect={async (line: Line) => {
            await window.gravity.chat.startLine(line);
            setSurface("app");
          }}
        />
      </div>
    );
  }

  return (
    <WorkbenchStateProvider>
      {/* 对话状态全应用一份(docs/43 §2.3):挂在这里与原先 Workbench 挂载的时机一致
          —— 它一直是「渲染但 hidden」的常驻页。**别往上挪**:登录 / 引导阶段挂上去
          会让 chat.history() 在还没有会话的时候就跑。
          ViewContextProvider 必须在**外层**:ChatProvider 发消息那一刻要读它(docs/43 §2.2)。 */}
      <ViewContextProvider>
        <ChatProvider>
          <AppShell onSignOut={() => setSurface("login")} />
        </ChatProvider>
      </ViewContextProvider>
    </WorkbenchStateProvider>
  );
}

/**
 * 应用主界面(技术方案 §3.11):分组侧栏 + 轨道自适应 IA。
 * 独立成组件:仅在 surface=app 时挂载,工作台状态钩子只在这里运行。
 */
function AppShell({ onSignOut }: { onSignOut: () => void }) {
  const [browserOpen, setBrowserOpen] = useState(false);
  const chat = useChat();
  const [page, setPageState] = useState<Page>("chat");
  const [requestedCanvasId, setRequestedCanvasId] = useState<string | null>(null);
  const [canvasWorkspaceOpen, setCanvasWorkspaceOpen] = useState(false);
  const [canvasSeedRequest, setCanvasSeedRequest] = useState<CanvasTaskSeedRequest | null>(null);
  const [creationMode,setCreationMode]=useState<CreationMode|null>(null);
  const [visitedCreation,setVisitedCreation]=useState<CreationMode[]>([]);
  const setPage=useCallback((next:Page)=>{setCreationMode(null);setPageState(next);},[]);
  useEffect(() => {
    const off = window.gravity?.canvas?.onOpen?.(({ canvasId }) => {
      if (canvasId) {
        setCanvasSeedRequest(null);
        setRequestedCanvasId(canvasId);
        setPage("canvas");
      }
    });
    return () => { off?.(); };
  }, [setPage]);
  const openCreation=useCallback((mode:CreationMode)=>{setPageState('chat');setBrowserOpen(false);setCreationMode(mode);setVisitedCreation(old=>old.includes(mode)?old:[...old,mode]);},[]);
  const [publishReturn, setPublishReturn] = useState<{taskId:string;profileId:string} | null>(null);
  const [directionDiscussion, setDirectionDiscussion] = useState<{ profileId: string; nonce: number } | null>(null);
  useEffect(() => { if (page !== "chat") setDirectionDiscussion(null); }, [page]);
  const [guideVisibility, setGuideVisibility] = useWorkshopMemory("workspace-guide", "collapsed", ["expanded", "collapsed"]);
  const guideExpanded = guideVisibility === "expanded";
  const [commandTask, setCommandTask] = useState<{taskId:string; nonce:number; profileId?:string} | null>(null);
  const [planBoardRequest,setPlanBoardRequest] = useState(0);
  const openPlanBoard = useCallback(() => { setCommandTask(null); setPlanBoardRequest(n => n + 1); setPage('calendar'); }, []);
  useEffect(() => { if (page !== 'calendar') setPlanBoardRequest(0); }, [page]);
  const [topicTask,setTopicTask]=useState<{taskId:string;kind:'image'|'video';profileId:string;nonce:number}|null>(null);
  useEffect(()=>{if(page!=='workshop')setTopicTask(null);},[page]);
  const [materialNavigation, setMaterialNavigation] = useState<{request: MaterialImageRequest; profileId: string | undefined} | null>(null);
  const [publishJump, setPublishJump] = useState<(PublishJumpContext & {page: PublishJumpPage}) | null>(null);
  useEffect(() => { if (publishJump && page !== publishJump.page) setPublishJump(null); }, [page, publishJump]);
  /** 从作品工作区带任务上下文进入数据中心；离开数据页即失效。 */
  const [dataTaskRequest, setDataTaskRequest] = useState<{taskId:string;nonce:number;reviewRecordIds?:string[]} | null>(null);
  useEffect(() => { if (page !== 'data') setDataTaskRequest(null); }, [page]);
  /** 右侧「合伙人」抽屉(docs/43 §2.1):关掉只是收起,会话不结束 */
  const [drawerOpen, setDrawerOpen] = useState(false);
  /**
   * 内容区滚动容器。切页时把它滚回顶部 —— 这是个独立的滚动容器,不重置的话会保留上一页的
   * 滚动位置,用户点进新页面时落在半中间:顶部的内容被滚过去了,看起来像"没有"。
   * 实机反馈(2026-09-21):进「内容工坊」直接看到「最近生成」,以为顶部那三张入口卡不见了。
   *
   * 与工作台「跳转到档案字段」的 scrollIntoView 不冲突:那个等下一帧 + smooth,晚于这次重置。
   */
  const mainRef = useRef<HTMLElement | null>(null);
  /**
   * 评审:从诊断页跳转过来要带的 issue 上下文。设为同一个原子动作(set page + set issue),
   * 避免落地页出现「page 已切但 issue 还没到」或反过来的中间帧。
   * 关闭后清除(用户点 X / 切到诊断以外的页面后 1 个动作就清空,避免老 issue 持续显示)。
   * 工作台单独读 highlightedIssue 决定是否自动开 ProfileCard 编辑(见 Workbench.tsx)。 */
  const [highlightedIssue, setHighlightedIssue] = useState<DiagnosisIssue | null>(null);
  /** 标记「下一个 page 变更来自 navigateWithIssue」,useEffect 据此跳过清 issue。
   *  不能用闭包变量(useEffect 闭包拿不到最新值),也不能用 state(state 变更会再触发渲染)。
   *  ref 是同步标记 —— setPage 同帧立刻标记,useEffect 下一帧读到再 reset。 */
  const navigatingWithIssueRef = useRef(false);
  const navigateWithIssue = useCallback((target: Page, issue?: DiagnosisIssue | null) => {
    navigatingWithIssueRef.current = true;
    setPage(target);
    setHighlightedIssue(issue ?? null);
  }, []);
  /** 普通跳转(从侧栏 / 命令面板 / 其他入口):useEffect 自动清 issue,这里只管 query 跟搜索面板 */
  const goPage = useCallback((id: Page) => {
    setPage(id);
    setQuery("");
    setSearchOpen(false);
    setCmdModalOpen(false);
  }, []);
  /**
   * 评审 #273 §1:任何非 navigateWithIssue 的 page 切换都要清掉 highlightedIssue,
   * 否则 banner 会跟着 page 一起平移到下个页面顶部。
   * —— Sidebar / CommandPalette / onCommandClick / 其他用 setPage / goPage 的入口都走这里。
   *  banner 关闭按钮不走 setPage,直接 setHighlightedIssue(null),useEffect 不触发,无需特殊处理。
   *  navigateWithIssue 已把 ref 置 true,useEffect 跳过清理避免误清刚设的 issue。 */
  useEffect(() => {
    if (navigatingWithIssueRef.current) {
      navigatingWithIssueRef.current = false;
      return;
    }
    setHighlightedIssue(null);
  }, [page]);

  // 评审 §3 段 PR-D 抽 hook(caveat 3):followup 订阅 + LLM consent 状态机
  // 替代 PR-E inline 实现;行为完全等价。
  const { pending, llmConsent, consentBusy, dismiss, enableConsent } = useFollowupBanner();

  const { state: wbState, refresh: refreshWorkspace } = useWorkbenchState();
  const inFirstTimeOnboarding =
    !creationMode &&
    !browserOpen &&
    (page === "chat" || page === "command") &&
    Boolean(wbState && !wbState.line);
  const autoHideGuide = inFirstTimeOnboarding || page === "canvas";
  useEffect(()=>{setCreationMode(null);setVisitedCreation([]);},[wbState?.profile?.id]);
  useEffect(()=>{mainRef.current?.scrollTo({top:0});},[creationMode]);
  const [browserReturn, setBrowserReturn] = useState<{ page: Page; profileId?: string; taskId?: string } | null>(null);
  useEffect(() => window.gravity.browserWorkspace.onReveal(() => {
    if (page !== 'chat' && page !== 'command') setBrowserReturn(previous => ({ page, profileId: wbState?.profile?.id, taskId: previous && previous.profileId === wbState?.profile?.id && previous.page === page ? previous.taskId : undefined }));
    setBrowserOpen(true); setPage('chat');
  }), [page, wbState?.profile?.id]);
  useEffect(() => {
    const source = (event: Event) => { const taskId = (event as CustomEvent).detail?.taskId; if (typeof taskId === 'string' && page === 'calendar') setBrowserReturn({ page, profileId: wbState?.profile?.id, taskId }); };
    window.addEventListener('gravity:comment-source', source);
    return () => window.removeEventListener('gravity:comment-source', source);
  }, [page, wbState?.profile?.id]);
  const [assetRevision,setAssetRevision]=useState(0);
  const planBundle = useWorkspacePlan(wbState?.profile?.id);
  const [restoredWorkspace,setRestoredWorkspace]=useState('');
  useEffect(()=>{const id=wbState?.profile?.id;if(!id||id===restoredWorkspace)return;let target:Page='chat';try{const saved=localStorage.getItem(`gravity:workspace-page:${id}`);if(saved==='command')target='chat';else if(saved==='diagnosis')target='strategy';else if(SIDEBAR_GROUPS.some(group=>group.items.some(item=>item.id===saved)))target=saved as Page;}catch{}setPage(target);setCommandTask(null);setRestoredWorkspace(id);},[wbState?.profile?.id,restoredWorkspace]);
  useEffect(()=>{const id=wbState?.profile?.id;if(id&&id===restoredWorkspace)try{localStorage.setItem(`gravity:workspace-page:${id}`,page);}catch{}},[page,wbState?.profile?.id,restoredWorkspace]);
  useWorkspaceScroll(mainRef,restoredWorkspace&&restoredWorkspace===wbState?.profile?.id?`${restoredWorkspace}:${page}`:'');

  // 搜索/命令面板状态
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [cmdModalOpen, setCmdModalOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [workbenchInConversation, setWorkbenchInConversation] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const modalSearchRef = useRef<HTMLInputElement>(null);

  const line = wbState?.line ?? null;

  useEffect(() => {
    if (!cmdModalOpen) return;
    const raf = requestAnimationFrame(() => {
      modalSearchRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [cmdModalOpen]);

  // ⌘K / Ctrl+K 聚焦搜索面板（侧栏折叠或画布全屏时弹居中命令面板）;⌘J / Ctrl+J 开合右侧合伙人抽屉(docs/43 §2.1)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        const el = searchRef.current;
        const inlineVisible = Boolean(el && el.offsetParent !== null);
        if (inlineVisible) {
          setCmdModalOpen(false);
          el!.focus();
          setSearchOpen(true);
        } else {
          setCmdModalOpen((open) => {
            const next = !open;
            if (!next) {
              setQuery("");
              setSearchOpen(false);
            }
            return next;
          });
        }
      } else if (key === "j") {
        e.preventDefault();
        setDrawerOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /**
   * 把「当前在哪一页」报给就地对话(docs/43 §2.4)。
   *
   * 页面切换时 `setPage` 会顺手清掉上一页的选中对象 —— 上一页选中的那篇稿子,
   * 在这一页没有意义,留着会让「这个」指向一个用户已经看不见的东西。
   */
  const { setPage: reportPage } = useViewContext();
  useEffect(() => { reportPage(page); }, [page, reportPage]);

  const [paletteCanvases, setPaletteCanvases] = useState<CanvasSummary[]>([]);
  useEffect(() => {
    if (!searchOpen && !cmdModalOpen) return;
    let disposed = false;
    void window.gravity?.canvas
      ?.list?.()
      .then((list) => {
        if (!disposed && Array.isArray(list)) {
          setPaletteCanvases(list.filter((c) => !c.isTemplate));
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [searchOpen, cmdModalOpen, wbState?.profile?.id]);

  const tasks = planBundle?.tasks ?? [];

  // 搜索匹配（页面 + 创作画布 + 计划任务 + 快捷行动）
  const navPages = Array.from(
    new Map(
      [...QUICK_NAV, ...SIDEBAR_GROUPS.flatMap((g) => g.items)]
        .filter((i) => !['weekly', 'workshop', 'review'].includes(i.id))
        .filter((i) => !i.lines || (line && i.lines.includes(line)))
        .map((i) => [i.id, i]),
    ).values(),
  );
  const q = query.trim().toLowerCase();
  const matchedPages = q ? navPages.filter((i) => `${i.label} ${i.searchTerms ?? ""}`.toLowerCase().includes(q)) : [];
  const matchedCanvases: PaletteCanvasItem[] = (
    q
      ? paletteCanvases.filter((c) => c.name.toLowerCase().includes(q))
      : cmdModalOpen
        ? paletteCanvases
        : []
  )
    .slice(0, q ? 5 : 3)
    .map((c) => ({ id: c.id, name: c.name, nodeCount: c.nodeCount }));
  const matchedTasks: PaletteTaskItem[] = q
    ? tasks
        .filter((t) =>
          `${t.topic} ${CHANNEL_LABELS[t.channel] ?? t.channel} ${t.date}`.toLowerCase().includes(q),
        )
        .slice(0, 5)
        .map((t) => ({
          id: t.id,
          topic: t.topic,
          channelLabel: CHANNEL_LABELS[t.channel] ?? t.channel,
          date: t.date,
        }))
    : [];
  const matchedActions = q ? QUICK_ACTIONS.filter((a) => a.label.toLowerCase().includes(q)) : QUICK_ACTIONS;

  const flatResults: FlatResult[] = [
    ...matchedPages.map((p) => ({ kind: "page" as const, id: p.id, item: p })),
    ...matchedCanvases.map((c) => ({ kind: "canvas" as const, id: c.id, item: c })),
    ...matchedTasks.map((t) => ({ kind: "task" as const, id: t.id, item: t })),
    ...matchedActions.map((a) => ({ kind: "action" as const, id: a.label, item: a })),
  ];
  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => {
    setActiveIndex(0);
  }, [q, line]);

  function openCanvasFromPalette(canvasId: string) {
    setCanvasSeedRequest(null);
    setRequestedCanvasId(canvasId);
    setPage("canvas");
    setQuery("");
    setSearchOpen(false);
    setCmdModalOpen(false);
  }

  function openTaskFromPalette(taskId: string) {
    const task = tasks.find((t) => t.id === taskId);
    openTaskAt(taskId, task?.status === "ready" || task?.status === "published" ? "publish" : "copy");
    setQuery("");
    setSearchOpen(false);
    setCmdModalOpen(false);
  }

  function runQuickAction(preset: string) {
    // 快捷行动 = 真实对话 preset
    void window.gravity.chat.send(preset);
    setPage("chat");
    setHighlightedIssue(null);
    setQuery("");
    setSearchOpen(false);
    setCmdModalOpen(false);
  }

  usePlanCreatedNavigation(wbState?.profile?.id, openPlanBoard);
  const [extraReviewCount, setExtraReviewCount] = useState(0);
  useEffect(() => {
    let disposed = false;
    const refreshExtraReviews = async () => {
      try {
        const [creationList, contentList] = await Promise.all([
          window.gravity.creations?.list?.().catch(() => []) ?? Promise.resolve([]),
          window.gravity.content?.list?.().catch(() => []) ?? Promise.resolve([]),
        ]);
        if (disposed) return;
        const planTaskIds = new Set(tasks.map((t) => t.id));
        const planContentIds = new Set(tasks.filter((t) => t.status === "review" && t.contentId).map((t) => t.contentId!));
        const extraCreations = (creationList as PlanTask[]).filter(
          (t) => t.status === "review" && Boolean(t.contentId) && !planTaskIds.has(t.id),
        );
        for (const c of extraCreations) {
          if (c.contentId) planContentIds.add(c.contentId);
        }
        const extraCanvas = (contentList as import("@gravity/core").GeneratedContent[]).filter(
          (c) => c.taskId?.startsWith("canvas:") && !planContentIds.has(c.id) && !isCanvasContentApproved(c.id),
        );
        setExtraReviewCount(extraCreations.length + extraCanvas.length);
      } catch {
        if (!disposed) setExtraReviewCount(0);
      }
    };
    const onReviewChanged = () => void refreshExtraReviews();
    const offPlan = window.gravity.plan?.onEvent?.(() => void refreshExtraReviews());
    const offChat = window.gravity.chat?.onEvent?.((event) => {
      if (event.type === "state-changed") void refreshExtraReviews();
    });
    window.addEventListener(REVIEW_CHANGED_EVENT, onReviewChanged);
    void refreshExtraReviews();
    return () => {
      disposed = true;
      offPlan?.();
      offChat?.();
      window.removeEventListener(REVIEW_CHANGED_EVENT, onReviewChanged);
    };
  }, [wbState?.profile?.id, tasks]);
  const readyCount = tasks.filter((t) => t.status === "ready").length;
  const runningCount = tasks.filter((t) => t.status === "generating").length;
  const guideActions = useGuideActions({
    profileId: wbState?.profile?.id ?? null,
    strategy: wbState?.strategy ?? null,
    chat,
    planRunning: wbState?.recomputeStatus?.kind === 'plan' && wbState.recomputeStatus.status === 'running',
    setPage,
    setCommandTask,
    onCloseAssistant: () => setDrawerOpen(false),
    onDiscussDirection: profileId => setDirectionDiscussion({ profileId, nonce: Date.now() }),
    onClearDirectionDiscussion: () => setDirectionDiscussion(null),
  });
  /** 单篇作品统一进入作品工作区；聚合页只负责找到它（docs/50 Phase 2）。 */
  const openTaskAt = useCallback((taskId: string, stage: TaskWorkspaceStage, variantId?: string) => {
    rememberTaskNavigation(taskId, stage, variantId);
    setCommandTask({ taskId, nonce: Date.now(), profileId: wbState?.profile?.id });
    setPage('calendar');
  }, [wbState?.profile?.id]);
  /** 发布成功后从作品工作区进入数据中心，读完可返回同一篇。 */
  const openTaskData = useCallback((taskId: string, reviewRecordIds?: string[]) => {
    setDataTaskRequest({ taskId, nonce: Date.now(), reviewRecordIds });
    setPage('data');
  }, []);
  /** 从单篇任务详情一键跳入创作画布：已有绑定画布直开，否则带入文案与渠道画幅预填。 */
  const canvasNavigation = useRef(0);
  useEffect(() => {
    canvasNavigation.current++;
    setCanvasSeedRequest(null);
    setRequestedCanvasId(null);
  }, [wbState?.profile?.id]);

  const openTaskInCanvas = useCallback(async (task: PlanTask, seedBrief?: string) => {
    const profileId = wbState?.profile?.id;
    if (!profileId || (task.profileId && task.profileId !== profileId)) return;
    const nonce = ++canvasNavigation.current;
    try {
      const existing = latestTaskCanvas(await window.gravity.canvas.list({ taskId: task.id }), task.id, profileId);
      if (nonce !== canvasNavigation.current) return;
      let format = task.format;
      let brief = seedBrief;
      if (!existing && !brief && task.contentId) {
        const content = await window.gravity.content.get(task.contentId) as GeneratedContent | null;
        if (nonce !== canvasNavigation.current) return;
        if (!content) throw Error("未能读取任务文案，请刷新后重试。");
        const saved = readTaskVariant(task.id);
        const variant = content.variants.find(v => v.id === saved) ?? content.variants[0];
        format = variant?.mediaKind ? (variant.mediaKind === "video" ? "video_script" : "note") : content.format ?? format;
        if (variant?.body) brief = taskBrief(task, variant.body);
      }
      setCreationMode(null);
      setBrowserOpen(false);
      setCommandTask({ taskId: task.id, nonce: Date.now(), profileId });
      setRequestedCanvasId(existing?.id ?? null);
      setCanvasSeedRequest({
        taskId: task.id, taskTitle: task.topic, channel: task.channel,
        brief: brief || taskBrief(task), ...taskCanvasDefaults({ format, channel: task.channel }),
        resumeId: existing?.id, nonce,
      });
      setPage('canvas');
    } catch (error) {
      if (nonce === canvasNavigation.current) {
        await alertDialog(error instanceof Error ? error.message : "请稍后重试。", { title: "打开任务画布失败" });
      }
    }
  }, [wbState?.profile?.id, setPage]);
  return (
    <ContentHandoffNavigation.Provider value={result=>{if(result.profileId!==wbState?.profile?.id)return;setCommandTask({taskId:result.taskId,nonce:Date.now(),profileId:result.profileId});setPage('calendar');setDrawerOpen(true);}}>
    <ContentHandoffStrategyNavigation.Provider value={profileId=>{if(profileId!==wbState?.profile?.id)return;if(!window.dispatchEvent(new CustomEvent('gravity:review-strategy',{cancelable:true})))return;setPage('strategy');setDrawerOpen(true);}}>
    <MaterialImageNavigation.Provider value={request => { setMaterialNavigation({request,profileId:wbState?.profile?.id}); setPage("workshop"); }}>
    <div className="gravity-app-shell gravity-glass-workspace flex h-screen overflow-hidden bg-background">
      <Sidebar
        page={page}
        setPage={setPage}
        line={line}
        profile={wbState?.profile ?? null}
        onNavigateChat={() => setPage("chat")}
        planBundle={planBundle}
        extraReviewCount={extraReviewCount}
        forceCompact={page === "canvas" && canvasWorkspaceOpen}
        runningCount={runningCount}
        readyCount={readyCount}
        tasksLength={tasks.length}
        onCommandClick={() => setPage("chat")}
        // 对话页上不给入口:那一页本身就是合伙人,再开一个抽屉只是并排放两遍同样的东西
        onToggleAssistant={page === "chat" ? undefined : () => setDrawerOpen((v) => !v)}
        searchSlot={
          <CommandPalette
            searchRef={searchRef}
            query={query}
            setQuery={setQuery}
            searchOpen={searchOpen}
            setSearchOpen={setSearchOpen}
            matchedPages={matchedPages}
            matchedCanvases={matchedCanvases}
            matchedTasks={matchedTasks}
            matchedActions={matchedActions}
            flatResults={flatResults}
            activeIndex={activeIndex}
            setActiveIndex={setActiveIndex}
            goPage={goPage}
            openCanvas={openCanvasFromPalette}
            openTask={openTaskFromPalette}
            runQuickAction={runQuickAction}
          />
        }
      />

      <ProductionActivityProvider key={wbState?.profile?.id ?? "loading"}><div className="gravity-workspace-column"><header className="gravity-workspace-top" hidden={page === "canvas" && canvasWorkspaceOpen}><span className="gravity-workspace-breadcrumb">工作空间 <span className="gravity-breadcrumb-separator">/</span> <strong className="gravity-breadcrumb-current">{creationMode ? `工作台 / ${creationChoices[creationMode]}` : SIDEBAR_GROUPS.flatMap(g => g.items).find(item => item.id === (page === 'diagnosis' ? 'strategy' : page))?.label ?? "工作台"}</strong></span><MediaJobActivity page={page} tasks={planBundle?.tasks ?? []} onOpenTask={(taskId,creativeKind)=>{setCommandTask(creativeKind?null:{taskId,nonce:Date.now(),profileId:wbState?.profile?.id});setPage(creativeKind?'workshop':'calendar');}} />
        <div className="gravity-workspace-view-controls">
          <button type="button" className="gravity-guide-toggle" aria-pressed={browserOpen && page === 'chat'} onClick={() => { setBrowserOpen(v => page === 'chat' ? !v : true); setPage('chat'); setGuideVisibility('collapsed'); }}>浏览器工作区</button>
          {!inFirstTimeOnboarding && (
            <button type="button" className="gravity-guide-toggle" aria-expanded={guideExpanded} aria-controls="workspace-guide" onClick={() => setGuideVisibility(guideExpanded ? "collapsed" : "expanded")}>
              {guideExpanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
              <span>{guideExpanded ? "收起指南" : "展开指南"}</span>
            </button>
          )}
          {wbState?.profile?.kind==='product'&&wbState.profile.url&&<WebsiteAssets key={wbState.profile.id+wbState.profile.url} id={wbState.profile.id} url={wbState.profile.url} visible={page==='assets'||page==='chat'||page==='calendar'||page==='canvas'} onImport={()=>{setAssetRevision(n=>n+1);window.dispatchEvent(new Event('gravity:site-import'))}}/>}
          <ThemeToggle />
          <WindowControls />
        </div>
      </header>
      {page === "canvas" && canvasWorkspaceOpen && <WindowControls floating />}
      {/* 隐藏时释放整块高度，但保留指南挂载，避免切换展示状态重置当前作品和步骤说明。 */}
      <div id="workspace-guide" className="workspace-guide-region" hidden={!guideExpanded || autoHideGuide}>
        {wbState && <WorkspaceJourney key={`journey:${wbState.profile?.id??'new'}`} profileId={wbState.profile?.id??null} page={page} tasks={tasks} taskId={commandTask?.profileId===wbState.profile?.id?commandTask?.taskId:undefined} providerMissing={wbState.providerName==='mock'} busy={chat.busy} onNavigate={target=>{if(target==='settings')setPublishJump({page:'settings',settingsSection:'models'});setPage(target);}} onContinue={guideActions.run}/>}
      </div>
      <main ref={mainRef} data-page={creationMode ? `creation-${creationMode}` : page} className="gravity-app-main min-w-0 flex-1 overflow-y-auto">
        <UpdateBanner />
        <AccountHealthBanner
          profileId={wbState?.profile?.id}
          hidden={page === "accounts" || (page === "canvas" && canvasWorkspaceOpen)}
          onOpenAccount={(accountId) => {
            setPublishJump({ page: "accounts", accountId });
            setPage("accounts");
          }}
        />
        {/* 评审 §3 段:高意向未回复评论顶部 banner(comment-followup 调度器推送)
            PR-D 抽 hook 后,数据来源 useFollowupBanner().pending;PR-E 加 llmConsent 时
            多显示「允许 AI 起草」按钮。 */}
        {pending && pending.total > 0 && (
          <div
            data-testid="comment-followup-banner"
            className="mx-auto mt-3 flex max-w-3xl items-center gap-3 rounded-md border border-orange-300 bg-orange-50 px-4 py-2.5 text-sm text-orange-900"
          >
            <AlertTriangle className="size-4 shrink-0" />
            <div className="flex-1">
              <span className="font-medium">
                {pending.total} 条高意向评论未回复
              </span>
              {pending.topRecord && (
                <span className="ml-2 text-xs text-orange-700/80">
                  (单条最多 {pending.topRecord.count} 条)
                </span>
              )}
              {!llmConsent && (
                <span className="ml-2 text-xs text-orange-700/80">
                  · 未启用 LLM 起草
                </span>
              )}
            </div>
            {!llmConsent && (
              <button
                type="button"
                className="rounded-md bg-orange-600 px-3 py-1 text-xs font-medium text-white hover:bg-orange-700 disabled:opacity-50"
                onClick={() => void enableConsent()}
                disabled={consentBusy}
                data-testid="comment-followup-consent"
              >
                {consentBusy ? "启用中..." : "允许 AI 起草"}
              </button>
            )}
            {/* 目标页 2026-09-21 起已从导航下架(见 nav-data 的 HIDDEN_NAV)。
                本 banner 属「回复待办」流,默认就不可达(docs/28 §5),这里一并保留、
                不单独接入口。 */}
            <button
              type="button"
              className="rounded-md border border-orange-300 bg-white px-3 py-1 text-xs font-medium text-orange-800 hover:bg-orange-100"
              onClick={() => setPage("comments")}
            >
              去看
            </button>
            <button
              type="button"
              aria-label="关闭"
              className="text-orange-700/60 hover:text-orange-900"
              onClick={() => dismiss()}
            >
              <X className="size-4" />
            </button>
          </div>
        )}
        {/* 评审 #XXX:跨页面重算进度指示器(position: fixed 浮动右下角) */}
        <RecomputeIndicator />
        <PlanPreferencesDialog />
        {/* 评审:诊断跳转上下文 banner。设在 <main> 顶部、所有目标页之前,不依赖各页自己实现。
            关闭 / 任意普通跳转(setPage)都会清空,避免老 issue 持续显示。 */}
        {highlightedIssue && (
          <HighlightedIssueBanner issue={highlightedIssue} onClose={() => setHighlightedIssue(null)} />
        )}
        {/* 对话页常驻挂载:浏览其他页面时聊天继续流式,返回不丢状态 */}
        {browserOpen && page === 'chat' && browserReturn && browserReturn.profileId === wbState?.profile?.id && <div className="px-6 py-2"><button type="button" className="wb-link" onClick={() => { if (browserReturn.taskId) openTaskAt(browserReturn.taskId, 'publish'); else setPage(browserReturn.page); setBrowserOpen(false); setBrowserReturn(null); }}>{browserReturn.page === 'calendar' ? '返回原任务，查看读取结果' : '返回来源页面'}</button></div>}
        {browserOpen && wbState?.profile && <BrowserWorkspace key={`browser-${wbState.profile.id}`} profileId={wbState.profile.id} obscured={drawerOpen || searchOpen || cmdModalOpen || dialogOpen} active={page === 'chat' || page === 'command'} taskTitle={tasks.find(task => task.id === commandTask?.taskId)?.topic} />}
        <div className={cn("h-full flex flex-col min-h-0", !creationMode && !browserOpen && (page === "chat" || page === "command") ? "" : "hidden")}>
          {wbState?.profile && wbState?.line && !workbenchInConversation && (
            <CreationTools
              onOpen={openCreation}
              onOpenCanvas={() => {
                setCreationMode(null);
                setBrowserOpen(false);
                setPage("canvas");
              }}
            />
          )}
          <div className="min-h-0 flex-1">
          <Workbench
            embeddedGuide
            onConversationChange={setWorkbenchInConversation}
            directionDiscussion={directionDiscussion?.profileId === wbState?.profile?.id ? directionDiscussion : null}
            onClearDirectionDiscussion={() => setDirectionDiscussion(null)}
            active={!creationMode && !browserOpen && (page==='chat'||page==='command')}
            onGuideNavigate={guideActions.run}
            tasks={planBundle?.tasks ?? null}
            onNavigateTask={task => openTaskAt(task.id, task.status === 'ready' || task.status === 'published' ? 'publish' : 'copy')}
            onOpenTask={taskId => { const task = tasks.find(item => item.id === taskId); openTaskAt(taskId, task?.status === 'ready' || task?.status === 'published' ? 'publish' : 'copy'); }}
            onOpenSettings={() => {setPublishJump({page:"settings",settingsSection:"models"});goPage("settings");}}
            onNavigate={setPage}
            onOpenCanvas={() => {
              setCreationMode(null);
              setBrowserOpen(false);
              setPage("canvas");
            }}
            highlightedIssue={highlightedIssue}
            onClearHighlight={() => setHighlightedIssue(null)}
          />
          </div>
        </div>
        {wbState?.profile && visitedCreation.map(mode=><CreationToolPage key={`${wbState.profile!.id}-${mode}`} profileId={wbState.profile!.id} initialMode={mode} onOpenSettings={()=>{setPublishJump({page:"settings",settingsSection:"models"});goPage("settings");}} onAssets={()=>setPage('assets')} active={creationMode===mode&&!browserOpen} onBack={()=>setPage('chat')} onCreated={task=>openTaskAt(task.id,'copy')}/>)}
        <PageErrorBoundary
          resetKey={`${page}:${wbState?.profile?.id ?? ""}`}
          scopeLabel="当前页面"
          onGoHome={() => setPage("chat")}
          homeLabel="返回工作台"
        >
        <Suspense fallback={<div className="p-6 text-sm text-muted-foreground" role="status">页面加载中…</div>}>
        {page === 'topics' && (wbState?.profile && hasRealProfile(wbState.profile) ? (
          <TopicDiscovery key={`topics-${wbState.profile.id}`} profileId={wbState.profile.id} onBack={()=>setPage('chat')} onCreated={(taskId,kind)=>{setTopicTask({taskId,kind,profileId:wbState.profile!.id,nonce:Date.now()});setCommandTask(null);setPage('workshop');}}/>
        ) : (
          <div className="gravity-content-page mx-auto max-w-[1180px] px-8 py-8">
            <EmptyStateCard
              icon={<Compass className="size-5" />}
              eyebrow="TOPIC DISCOVERY"
              title="先确认定位方向，再抓取平台热点"
              description="热点发现会结合你的业务档案与赛道受众过滤小红书、抖音实时热点。花 30 秒完成建档后即可自动抓榜，也可以先回创作画布直接出片。"
              hints={["30 秒建立产品或个人档案", "自动按受众过滤高相关热点", "选中热点一键进入创作与画布"]}
              primaryAction={{ label: "前往完成建档", onClick: () => setPage("chat") }}
              secondaryAction={{ label: "先去创作画布", onClick: () => setPage("canvas") }}
            />
          </div>
        ))}
        {(page === "diagnosis" || page === "strategy") && <PositioningPlanning key={`${wbState?.profile?.id ?? "new"}:${page}`} page={page} tasks={planBundle?.tasks ?? null} onViewTasks={openPlanBoard} onDiscussDirection={() => { if (!wbState?.profile) return; setDirectionDiscussion({profileId: wbState.profile.id, nonce: Date.now()}); setDrawerOpen(false); setPage("chat"); }} onNavigate={navigateWithIssue} onOpenSettings={() => {setPublishJump({page:"settings",settingsSection:"models"});goPage("settings");}} />}
        {['accounts','settings'].includes(page) && publishReturn?.profileId === wbState?.profile?.id && publishReturn && <section className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4" aria-label="返回正在准备的作品"><p>正在为「{tasks.find(t=>t.id===publishReturn.taskId)?.topic ?? '当前作品'}」准备发布账号与连接。</p><button type="button" className="rounded-md bg-primary px-4 py-2 text-primary-foreground" onClick={()=>{openTaskAt(publishReturn.taskId,'publish');setPublishReturn(null);}}>返回这篇继续发布</button></section>}
        {page === "accounts" && <AccountsCenter onOpenData={() => setPage("data")} initialAccountId={publishJump?.page === "accounts" ? publishJump.accountId : undefined} onOpenSettings={() => setPage("settings")} />}
        <RetainedView key={`workshop-${wbState?.profile?.id ?? "loading"}`} active={page === "workshop"}><ContentWorkshop profileKind={wbState?.profile?.kind} mediaTaskRequest={topicTask?.profileId===wbState?.profile?.id?topicTask:null} onOpenTask={taskId => openTaskAt(taskId, 'copy')} taskRequest={page === "workshop" && commandTask?.profileId === wbState?.profile?.id ? commandTask : null} onNavigate={setPage} externalMaterialRequest={materialNavigation?.profileId === wbState?.profile?.id ? materialNavigation?.request : null} onMaterialReturn={() => { setMaterialNavigation(null); setPage("calendar"); }} /></RetainedView>
        <RetainedView
          key={`canvas-${wbState?.profile?.id ?? "loading"}`}
          active={page === "canvas"}
          className={page === "canvas" ? "flex h-full min-h-0 flex-1 flex-col" : undefined}
        >
          <CanvasPage
            initialCanvasId={requestedCanvasId}
            taskId={canvasSeedRequest?.taskId ?? null}
            seedRequest={canvasSeedRequest}
            onClearSeed={() => setCanvasSeedRequest(null)}
            boundTasks={tasks}
            onOpenBoundTask={(tid) => openTaskAt(tid, 'copy')}
            onNavigateReview={() => setPage("review")}
            onOpenSettings={() => {
              setPublishJump({ page: "settings", settingsSection: "models" });
              goPage("settings");
            }}
            onWorkspaceModeChange={setCanvasWorkspaceOpen}
          />
        </RetainedView>
        {page === "review" && (
          <ReviewCenter
            initialTaskId={commandTask?.profileId === wbState?.profile?.id ? commandTask?.taskId : undefined}
            onNavigate={setPage}
            onOpenTask={taskId => openTaskAt(taskId, 'copy')}
            onOpenCanvas={canvasId => { setCanvasSeedRequest(null); setRequestedCanvasId(canvasId); setPage("canvas"); }}
          />
        )}
        {page === "assets" && <AssetLibrary key={assetRevision} workspaceId={wbState?.profile?.id ?? "no-profile"} onOpenAccounts={() => setPage("accounts")} onSendToCanvas={(canvasId) => { setCanvasSeedRequest(null); setRequestedCanvasId(canvasId); setPage("canvas"); }} />}
        <RetainedView key={`calendar-${wbState?.profile?.id ?? "loading"}`} active={page === "calendar"}>{(page === "calendar" || materialNavigation?.profileId === wbState?.profile?.id && !!materialNavigation) && <CalendarPage boardRequest={planBoardRequest} taskRequest={page === "calendar" && commandTask?.profileId === wbState?.profile?.id ? commandTask : null} onOpenData={openTaskData} onOpenAccounts={taskId => { if(wbState?.profile)setPublishReturn({taskId,profileId:wbState.profile.id});setPage("accounts"); }} onOpenSettings={taskId => { if(wbState?.profile)setPublishReturn({taskId,profileId:wbState.profile.id});setPage("settings"); }} onOpenCanvas={(task, brief) => void openTaskInCanvas(task, brief)} />}</RetainedView>
        {page === "queue" && <PublishQueue onOpenTasks={openPlanBoard} initialTaskId={publishJump?.page === "queue" ? publishJump.taskId : commandTask?.profileId===wbState?.profile?.id?commandTask?.taskId:undefined} onOpenTask={taskId => openTaskAt(taskId, 'publish')} onAdjustContent={target=>{
          if(target.profileId!==wbState?.profile?.id)return;
          openTaskAt(target.taskId, 'copy', target.variantId);
        }} />}
        {page === "autopublish" && <AutoPublish onNavigate={(target,context) => { setPublishJump({page:target,...context}); setPage(target); }} />}
        {(page === "data" || page === "weekly") && <DataCenterModule key={`data-${wbState?.profile?.id ?? "loading"}`} profileId={wbState?.profile?.id} page={page} onNavigate={setPage} taskRequest={page === 'data' ? dataTaskRequest : null} onOpenTask={taskId => openTaskAt(taskId, 'publish')} />}
        {/* 「评论与互动」2026-09-21 起从导航下架(风控,见 nav-data 的 HIDDEN_NAV):
            路由保留,页面组件与它依赖的 IPC / 聚类 / 手动录入一字未动,只撤入口。 */}
        {page === "comments" && <CommentsCenter />}
        {page === "billing" && <Subscription onOpenSettings={() => { setPublishJump({ page: "settings", settingsSection: "services" }); goPage("settings"); }} />}
        {page === "settings" && (
          <Settings
            onServiceChanged={()=>void refreshWorkspace()}
            onOpenWorkspace={() => setPage("chat")}
            workspaceProfile={wbState?.profile}
            initialSection={publishJump?.page === "settings" ? publishJump.settingsSection : undefined}
            onSignOut={() => {
              setPage("chat");
              onSignOut();
            }}
          />
        )}
        </Suspense>
        </PageErrorBoundary>
      </main></div></ProductionActivityProvider>

      {/* 就地对话(docs/43 §2.1):任意页都能用 ⌘/Ctrl+J 唤出,内容与「工作台 · 对话」
          是**同一份会话**。对话页上不渲染 —— 那一页本身就是它,再开一个只是把同样的东西
          并排放两遍。 */}
      {page !== "chat" && (
        <ChatDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} onOpenSettings={() => {setPublishJump({page:"settings",settingsSection:"models"});goPage("settings");}} />
      )}
      {cmdModalOpen && (
        <CommandPalette
          floating
          onDismiss={() => {
            setCmdModalOpen(false);
            setQuery("");
            setSearchOpen(false);
          }}
          searchRef={modalSearchRef}
          query={query}
          setQuery={setQuery}
          searchOpen={true}
          setSearchOpen={setSearchOpen}
          matchedPages={matchedPages}
          matchedCanvases={matchedCanvases}
          matchedTasks={matchedTasks}
          matchedActions={matchedActions}
          flatResults={flatResults}
          activeIndex={activeIndex}
          setActiveIndex={setActiveIndex}
          goPage={goPage}
          openCanvas={openCanvasFromPalette}
          openTask={openTaskFromPalette}
          runQuickAction={runQuickAction}
        />
      )}
      <GlobalDialogHost onOpenChange={setDialogOpen} />
      {guideActions.dialog}
    </div>
    </MaterialImageNavigation.Provider></ContentHandoffStrategyNavigation.Provider></ContentHandoffNavigation.Provider>
  );
}

function StartupProgress({onRetry}:{onRetry:()=>void}){
 const [slow,setSlow]=useState(false);
 useEffect(()=>{const timer=setTimeout(()=>setSlow(true),15000);return()=>clearTimeout(timer);},[]);
 return <main className="gravity-startup-progress"><h1>正在打开你的工作空间</h1><p role="status">{slow?'连接比平时慢，正在等待会话信息。你可以重新连接。':'正在确认登录状态，已有内容会保留。'}</p>{slow&&<button onClick={onRetry}>重新连接</button>}</main>;
}
