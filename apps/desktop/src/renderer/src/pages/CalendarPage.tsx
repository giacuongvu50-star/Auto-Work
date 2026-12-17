import { TaskCanvasShortcut } from "@/components/plan/TaskCanvasShortcut";
import LoadErrorBar from '@/components/LoadErrorBar';
import { useWorkshopMemory } from "@/components/content/workspace/tasks/useWorkshopMemory";
import ChannelIcon from "@/components/layout/ChannelIcon";
import WorkspaceMetrics from "@/components/layout/WorkspaceMetrics";
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, CheckCircle2, ListTodo, Send, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { EmptyStateCard } from "@/components/ui/EmptyStateCard";
import { confirmDialog } from "@/lib/uiDialog";
import type { Plan, PlanTask, PublishJob } from "@gravity/core";
import { addDays, CHANNEL_LABELS } from "@gravity/core";
import { cn } from "@/lib/utils";
import TaskDetail from "@/components/plan/TaskDetail";
import IndependentCreationPage, { independentMode } from "@/components/creative-workspace/IndependentCreationPage";
import PlanBoard from "@/pages/PlanBoard";
import StaleBanner from "@/components/workbench/StaleBanner";
import { Button } from "@/components/ui/button";

const CREATION_PAGE_SIZE = 6;

function buildPageNumbers(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  if (current <= 4) {
    return [1, 2, 3, 4, 5, "ellipsis", total];
  }
  if (current >= total - 3) {
    return [1, "ellipsis", total - 4, total - 3, total - 2, total - 1, total];
  }
  return [1, "ellipsis", current - 1, current, current + 1, "ellipsis", total];
}

/** 发布日历:月历视图(任务按日期落格)+ 任务看板(沿用 M1 执行板) */
export default function CalendarPage({ taskRequest, boardRequest, onOpenData, onOpenAccounts, onOpenSettings, onOpenCanvas }: { taskRequest?: {taskId:string;nonce:number} | null; boardRequest?: number; onOpenData?: (taskId: string, reviewRecordIds?: string[]) => void; onOpenAccounts?: (taskId: string) => void; onOpenSettings?: (taskId: string) => void; onOpenCanvas?: (task: PlanTask, seedBrief?: string) => void } = {}) {
  const [bundle, setBundle] = useState<{ plan: Plan; tasks: PlanTask[] } | null>(null);
  const [works, setWorks] = useState<PlanTask[]>([]);
  const [jobs, setJobs] = useState<PublishJob[]>([]);
  const [workError, setWorkError] = useState('');
  const [openWorkId, setOpenWorkId] = useState('');
  const [loadError,setLoadError]=useState('');
  const [loading,setLoading]=useState(true);
  const [startingPlan, setStartingPlan] = useState(false);
  const [generationError, setGenerationError] = useState("");
  const [showBlankCalendar, setShowBlankCalendar] = useState(false);
  const [channelFilter, setChannelFilter] = useState<"all" | PlanTask["channel"]>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | PlanTask["status"]>("all");
  const [unscheduledPage, setUnscheduledPage] = useState(1);
  const [scheduledWorkPage, setScheduledWorkPage] = useState(1);
  const [deletingWorkIds, setDeletingWorkIds] = useState<string[]>([]);
  const todayCellRef = useRef<HTMLDivElement | null>(null);
  const startPlan = async () => {
    if (startingPlan) return;
    setStartingPlan(true);
    setGenerationError("");
    try { await window.gravity.workbench.recomputePlan(); }
    catch (error) { setGenerationError(error instanceof Error ? error.message : "暂时无法开始生成，请重试"); }
    finally { setStartingPlan(false); }
  };
  const revision=useRef(0);
  const [tab, setTab] = useState<"calendar" | "board">("calendar");
  // 评审 #XXX:stale banner 状态
  const [stale, setStale] = useState<{ stale: boolean; reasons: string[] }>({
    stale: false,
    reasons: [],
  });

  const refresh = useCallback(async () => {
    const request=++revision.current;
    const refreshWorks = async () => {
      try {
        const rows = await window.gravity.creations.list();
        if (request === revision.current) setWorks(rows);
        const scheduled = rows.length ? await window.gravity.publish.listJobs() as PublishJob[] : [];
        if (request === revision.current) { setJobs(scheduled); setWorkError(''); }
      } catch (error) {
        if (request === revision.current) setWorkError(error instanceof Error ? error.message : '独立创作读取失败');
      }
    };
    const pendingWorks = refreshWorks();
    try {
      const next=(await window.gravity.plan.get()) as { plan: Plan; tasks: PlanTask[] } | null;
      if(request!==revision.current)return;
      setBundle(next);setLoadError('');
    } catch(err) {
      if(request===revision.current)setLoadError(err instanceof Error?err.message:'计划读取失败，请重试');
    } finally {await pendingWorks;if(request===revision.current)setLoading(false);}
  }, []);

  const refreshStale = useCallback(async () => {
    try {
      const info = (await window.gravity.workbench.staleInfo()) as {
        plan: { stale: boolean; reasons: string[] };
      };
      setStale(info.plan);
    } catch {
      // best-effort,不阻塞
    }
  }, []);

  useEffect(() => {
    void refresh();
    void refreshStale();
    // plan:event 触发时既要 refresh bundle 也要 refresh stale
    const off = window.gravity.plan.onEvent(() => {
      void refresh();
      void refreshStale();
    });
    const sync = () => { void refresh().catch(() => {}); };
    const offPublish = window.gravity.publish.subscribe(sync);
    window.addEventListener("focus", sync);
    const timer = setInterval(() => { if (!document.hidden) sync(); }, 10_000);
    return () => { revision.current++; off(); offPublish(); window.removeEventListener("focus", sync); clearInterval(timer); };
  }, [refresh, refreshStale]);

  const plan = bundle?.plan ?? null;
  const tasks = bundle?.tasks ?? [];

  const workIds = new Set(works.map(work => work.id));
  const datesByWork = new Map<string, Set<string>>();
  for (const job of jobs) {
    if (!workIds.has(job.taskId) || job.status === "failed_abandoned" || !job.scheduledAt) continue;
    const dates = datesByWork.get(job.taskId) ?? new Set<string>();
    dates.add(fmt(new Date(job.scheduledAt)));
    datesByWork.set(job.taskId, dates);
  }
  const scheduledWorks = works.flatMap(work => [...(datesByWork.get(work.id) ?? [])].map(date => ({...work, date})));
  const unscheduled = works.filter(work => !datesByWork.has(work.id));
  const allTasks = [...tasks, ...works];
  const calendarTasks = [...tasks, ...scheduledWorks];
  const availableChannels = Array.from(new Set(calendarTasks.map((t) => t.channel)));
  const filteredCalendarTasks = calendarTasks.filter(
    (t) =>
      (channelFilter === "all" || t.channel === channelFilter) &&
      (statusFilter === "all" || t.status === statusFilter),
  );
  const hasCalendarFilter = channelFilter !== "all" || statusFilter !== "all";
  const tasksByDate = new Map<string, PlanTask[]>();
  for (const t of filteredCalendarTasks) {
    const list = tasksByDate.get(t.date) ?? [];
    list.push(t);
    tasksByDate.set(t.date, list);
  }

  function fmt(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
  const mondayOf = (d: Date) => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };

  /**
   * 月历范围 = **计划自己的窗口**,而不是"起始日所在的那一个月"。
   *
   * 2026-09-22 实机反馈:9/21 生成的 执行计划横跨两个月,而原先只渲染 9 月 ——
   * 10/1~10/20 那 20 条任务**根本不在页面上**。现在按 `plan.days` 铺满整窗口,两端补齐整周;
   * 若还有落在窗口外的任务(历史残留),一并纳进网格,不留看不见的数据。
   */
  const windowStart = plan ? new Date(`${plan.startDate}T00:00:00`) : null;
  // addDays 是 core 的字符串日期工具("2026-09-21" → "2026-10-20"),不是 Date 运算
  const windowEnd = plan ? new Date(`${addDays(plan.startDate, plan.days - 1)}T00:00:00`) : null;
  const taskDates = calendarTasks.map((t) => new Date(`${t.date}T00:00:00`)).filter((d) => !isNaN(d.getTime())).sort((a, b) => a.getTime() - b.getTime());
  const first = windowStart && (!taskDates.length || windowStart < taskDates[0]) ? windowStart : taskDates[0] ?? new Date();
  const lastDate = taskDates[taskDates.length - 1];
  const last = windowEnd && (!lastDate || windowEnd > lastDate) ? windowEnd : lastDate ?? first;
  const gridStart = mondayOf(first);
  const gridEnd = mondayOf(last);
  gridEnd.setDate(gridEnd.getDate() + 6);
  const cells: Date[] = [];
  for (const d = new Date(gridStart); d.getTime() <= gridEnd.getTime(); d.setDate(d.getDate() + 1)) cells.push(new Date(d));
  const inWindow = (d: Date) => (!windowStart || d.getTime() >= windowStart.getTime()) && (!windowEnd || d.getTime() <= windowEnd.getTime());
  const rangeLabel = windowStart && windowEnd ? `${windowStart.getMonth() + 1}/${windowStart.getDate()} – ${windowEnd.getMonth() + 1}/${windowEnd.getDate()}` : "";

  const STATUS_LABEL: Record<PlanTask["status"], string> = {
    todo: "待生成", generating: "生成中", review: "待审核", ready: "待发布", published: "已发布", skipped: "已跳过",
  };
  const todayKey = fmt(new Date());
  const [selectedTaskId,rememberSelectedTask]=useWorkshopMemory(`calendar-task:${plan?.id??'loading'}`);
  const setSelectedTask=(task:PlanTask|null)=>rememberSelectedTask(task?.id??'');

  useEffect(() => {
    if (!taskRequest) return;
    if (works.some(w => w.id === taskRequest.taskId)) {
      setOpenWorkId(taskRequest.taskId);
      setSelectedTask(null);
      return;
    }
    setSelectedTask({id:taskRequest.taskId} as PlanTask);
  }, [taskRequest?.taskId, taskRequest?.nonce, plan?.id, works]);
  const boardKey = boardRequest ? `${boardRequest}:${plan?.id ?? 'loading'}` : '';
  const [appliedBoardKey, setAppliedBoardKey] = useState('');
  useEffect(() => { if (boardKey) { setTab('board'); rememberSelectedTask(''); setAppliedBoardKey(boardKey); } }, [boardKey, rememberSelectedTask]);
  const activeTask = boardKey && appliedBoardKey !== boardKey ? undefined : tasks.find(t => t.id === selectedTaskId);
  if (!bundle && loadError) return <div className="p-6"><LoadErrorBar message={loadError} onRetry={()=>void refresh()}/></div>;
  if (loading) return <p className="p-6" role="status">正在读取发布日历…</p>;
  const openWork = works.find(work => work.id === openWorkId);
  if (openWork) return <IndependentCreationPage key={openWork.id} profileId={openWork.profileId ?? openWork.planId.slice('creation:'.length)} mode={independentMode(openWork)} initialTaskId={openWork.id} active onOpenSettings={onOpenSettings ? () => onOpenSettings(openWork.id) : undefined} backLabel="返回发布日历" onBack={() => {setOpenWorkId(''); void refresh();}} />;
  if (activeTask) return <>{loadError&&<LoadErrorBar message={loadError} onRetry={()=>void refresh()}/>}<TaskDetail key={activeTask.id} task={activeTask} onClose={() => setSelectedTask(null)} onChanged={() => void refresh()} onTaskReplaced={rememberSelectedTask} onOpenData={onOpenData} onOpenAccounts={onOpenAccounts ? () => onOpenAccounts(activeTask.id) : undefined} onOpenSettings={onOpenSettings ? () => onOpenSettings(activeTask.id) : undefined} onOpenCanvas={onOpenCanvas} /></>;

  const scheduledWorkItems = works.filter(work => datesByWork.has(work.id));
  const deleteCreations = async (targets: PlanTask[], confirmText: string) => {
    const deletable = targets.filter((w) => w.status !== "generating");
    if (!deletable.length || deletingWorkIds.length > 0) return;
    if (!(await confirmDialog(confirmText))) return;
    const fn = window.gravity.creations?.remove;
    if (!fn) return;
    const ids = deletable.map((w) => w.id);
    setDeletingWorkIds(ids);
    setWorkError("");
    try {
      await fn(ids);
      await refresh();
    } catch (error) {
      setWorkError(error instanceof Error ? error.message : "删除未排期创作失败，请重试");
    } finally {
      setDeletingWorkIds([]);
    }
  };

  return (
    <div className="gravity-content-page mx-auto max-w-[1540px] space-y-4 px-8 py-8">
      {loadError&&<LoadErrorBar message={loadError} onRetry={()=>void refresh()}/>}
      {workError && <LoadErrorBar message={workError} onRetry={() => void refresh()} />}
      {generationError && <p role="alert" className="text-sm text-destructive">{generationError}</p>}
      <StaleBanner
        kind="plan"
        stale={stale}
        onRecompute={async () => {
          // IPC 触发 LLM 重算 + 落库 + emit plan:event → 上面 useEffect 自动 refresh
          await window.gravity.workbench.recomputePlan();
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">发布日历</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {plan ? `已有 ${tasks.length} 条任务 · 每次安排接下来 7 天` : works.length ? `已有 ${works.length} 项独立创作，可在任务看板继续制作。` : "还没有内容安排，可以先在工作台确定第一篇，再按需生成一周安排。"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
        <Button variant={plan?"outline":"default"} disabled={startingPlan || Boolean(loadError)} onClick={() => void startPlan()}>
          {startingPlan ? "正在打开偏好选择…" : plan ? "安排下一周" : "安排接下来7天"}
        </Button>
        <div className="flex rounded-lg border border-border p-1">
          {(
            [
              ["calendar", "月历"],
              ["board", "任务看板"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              aria-pressed={tab === key}
              className={cn(
                "rounded-md px-4 py-1.5 text-sm transition-colors",
                tab === key ? "bg-accent text-accent-foreground ring-1 ring-primary-border" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        </div>
      </div>

      {plan&&<p className="text-sm text-muted-foreground">点击一条任务，继续文案、画面和发布准备。这里的日期是内容计划；需要定时发布时，请在任务的发布步骤另行确认。</p>}
      <WorkspaceMetrics items={[
        { label: "全部任务", value: allTasks.length, note: `计划任务 ${tasks.length} · 独立创作 ${works.length}`, icon: <ListTodo className="size-4" /> },
        { label: "待审核", value: allTasks.filter(t => t.status === "review").length, note: "发布前需要确认", icon: <ShieldCheck className="size-4" /> },
        { label: "待发布", value: allTasks.filter(t => t.status === "ready").length, note: "已审核通过", icon: <Send className="size-4" /> },
        { label: "已发布", value: allTasks.filter(t => t.status === "published").length, note: "已完成发布的任务", icon: <CheckCircle2 className="size-4" /> },
      ]} />

      {tab === "board" ? (
        <>
          {(
            [
              {
                key: "unscheduled",
                label: "未排期创作",
                rows: unscheduled,
                page: unscheduledPage,
                setPage: setUnscheduledPage,
                allowDelete: true,
              },
              {
                key: "scheduled",
                label: "已排期创作",
                rows: scheduledWorkItems,
                page: scheduledWorkPage,
                setPage: setScheduledWorkPage,
                allowDelete: false,
              },
            ] as const
          ).map(({ key, label, rows, page, setPage, allowDelete }) => {
            if (rows.length === 0) return null;
            const totalPages = Math.max(1, Math.ceil(rows.length / CREATION_PAGE_SIZE));
            const currentPage = Math.min(page, totalPages);
            const start = (currentPage - 1) * CREATION_PAGE_SIZE;
            const pageRows = rows.slice(start, start + CREATION_PAGE_SIZE);
            const busy = deletingWorkIds.length > 0;
            const deletableCount = rows.filter((w) => w.status !== "generating").length;
            return (
              <section key={key} aria-label={label} className="rounded-xl border border-border bg-card p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-semibold">
                    {label} <small className="text-muted-foreground">{rows.length}</small>
                  </h2>
                  {allowDelete && deletableCount > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={busy}
                      onClick={() =>
                        void deleteCreations(
                          rows,
                          `确认删除全部 ${deletableCount} 条未排期创作？删除后不会影响已生成的素材库文件，但任务记录不可恢复。`,
                        )
                      }
                    >
                      <Trash2 className="mr-1 size-3.5" />
                      {busy ? "正在删除…" : `清空未排期（${deletableCount}）`}
                    </Button>
                  )}
                </div>
                <ul className="divide-y divide-border">
                  {pageRows.map((work) => {
                    const removing = deletingWorkIds.includes(work.id);
                    return (
                      <li key={work.id} className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setOpenWorkId(work.id)}
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-3 text-left hover:bg-accent focus-visible:ring-2"
                        >
                          <ChannelIcon channel={work.channel} size={24} />
                          <span className="min-w-0 flex-1 break-words">
                            {work.topic}
                            <small className="ml-2 text-muted-foreground">· {work.id.slice(-6)}</small>
                          </span>
                          <span className="text-sm text-muted-foreground">{STATUS_LABEL[work.status]}</span>
                          <span aria-hidden="true">›</span>
                        </button>
                        {allowDelete && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-8 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            aria-label="删除这条未排期创作"
                            title={work.status === "generating" ? "生成中的创作暂不可删除" : `删除「${work.topic}」`}
                            disabled={busy || work.status === "generating"}
                            onClick={() =>
                              void deleteCreations(
                                [work],
                                `确认删除未排期创作「${work.topic}」？删除后任务记录不可恢复。`,
                              )
                            }
                          >
                            <Trash2 className={cn("size-4", removing && "animate-pulse")} />
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {totalPages > 1 && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                    <span>
                      第 {currentPage} / {totalPages} 页 · 每页 {CREATION_PAGE_SIZE} 条（共 {rows.length} 条）
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        disabled={currentPage <= 1}
                        onClick={() => setPage(Math.max(1, currentPage - 1))}
                      >
                        上一页
                      </Button>
                      <div className="flex items-center gap-1" role="group" aria-label={`${label}页码按钮`}>
                        {buildPageNumbers(currentPage, totalPages).map((item, idx) =>
                          item === "ellipsis" ? (
                            <span
                              key={`ellipsis-${idx}`}
                              aria-hidden="true"
                              className="px-1 text-xs text-muted-foreground select-none"
                            >
                              …
                            </span>
                          ) : (
                            <Button
                              key={item}
                              type="button"
                              size="sm"
                              variant={item === currentPage ? "default" : "outline"}
                              aria-label={`第 ${item} 页`}
                              aria-current={item === currentPage ? "page" : undefined}
                              className="h-7 min-w-7 px-2 text-xs tabular-nums"
                              onClick={() => setPage(item)}
                            >
                              {item}
                            </Button>
                          ),
                        )}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        disabled={currentPage >= totalPages}
                        onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                      >
                        下一页
                      </Button>
                      <select
                        aria-label={`${label}选择页码`}
                        value={currentPage}
                        onChange={(e) => setPage(Number(e.target.value))}
                        className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                      >
                        {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                          <option key={p} value={p}>
                            第 {p} 页
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </section>
            );
          })}
          {(plan || !works.length) && <PlanBoard onOpenTask={setSelectedTask} onOpenCanvas={onOpenCanvas} />}
        </>
      ) : !loading && !loadError && !plan && allTasks.length === 0 && !showBlankCalendar ? (
        <EmptyStateCard
          icon={<CalendarDays className="size-5" />}
          eyebrow="PUBLISHING SCHEDULE"
          title="还没有排期内容，开启第一周节奏"
          description="告诉 Gravity 你的更新频率和侧重渠道，快速生成接下来 7 天的选题与发布安排；也可以先查看空白月历或进入任务看板。"
          hints={["定制 7 天更新节奏", "按日期追踪审核与发布", "点击任务直达创作画布"]}
          primaryAction={{
            label: startingPlan ? "正在打开偏好选择…" : "生成我的首周计划",
            disabled: startingPlan || Boolean(loadError),
            onClick: () => void startPlan(),
            icon: <Sparkles className="size-4" />,
          }}
          secondaryAction={{
            label: "查看空白月历",
            onClick: () => setShowBlankCalendar(true),
          }}
        />
      ) : (
        <section className="gravity-publish-calendar">
          <header className="gravity-calendar-toolbar">
            <div><span className="gravity-page-eyebrow">PUBLISHING SCHEDULE</span><h2>{plan ? `${rangeLabel}` : `${first.getFullYear()} 年 ${first.getMonth() + 1} 月`}</h2><p>{plan ? `${plan.days} 天创作周期 · ${hasCalendarFilter ? `已筛选 ${filteredCalendarTasks.length} / ${calendarTasks.length} 条` : `${tasks.length} 条计划任务`}` : scheduledWorks.length ? "独立创作发布安排" : "已排期的任务会显示在对应日期"}</p></div>
            <div className="flex flex-wrap items-center gap-2">
              {availableChannels.length > 1 && (
                <div className="flex flex-wrap items-center gap-1" role="group" aria-label="按渠道筛选日历">
                  <button
                    type="button"
                    aria-pressed={channelFilter === "all"}
                    onClick={() => setChannelFilter("all")}
                    className={cn(
                      "rounded-md border px-2 py-1 text-xs transition-colors",
                      channelFilter === "all"
                        ? "border-primary bg-accent font-medium text-accent-foreground"
                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    全部渠道
                  </button>
                  {availableChannels.map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      aria-pressed={channelFilter === ch}
                      onClick={() => setChannelFilter((cur) => (cur === ch ? "all" : ch))}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors",
                        channelFilter === ch
                          ? "border-primary bg-accent font-medium text-accent-foreground"
                          : "border-border bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <ChannelIcon channel={ch} size={14} />
                      {CHANNEL_LABELS[ch] ?? ch}
                    </button>
                  ))}
                </div>
              )}
              <div className="gravity-calendar-legend" role="group" aria-label="按状态筛选日历">
                {(["todo", "generating", "review", "ready", "published", "skipped"] as const).map(status => (
                  <button
                    key={status}
                    type="button"
                    data-status={status}
                    aria-pressed={statusFilter === status}
                    title={`仅看「${STATUS_LABEL[status]}」任务`}
                    onClick={() => setStatusFilter((cur) => (cur === status ? "all" : status))}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-xs transition-colors",
                      statusFilter === status
                        ? "bg-accent font-medium text-foreground ring-1 ring-primary"
                        : "hover:bg-accent/60",
                    )}
                  >
                    <i/>{STATUS_LABEL[status]}
                  </button>
                ))}
              </div>
              {hasCalendarFilter && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setChannelFilter("all");
                    setStatusFilter("all");
                  }}
                >
                  清除筛选
                </Button>
              )}
              {cells.some((d) => fmt(d) === todayKey) && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    todayCellRef.current?.scrollIntoView?.({
                      behavior: "smooth",
                      block: "center",
                      inline: "center",
                    });
                  }}
                >
                  定位今天
                </Button>
              )}
            </div>
          </header>
          <div className="gravity-calendar-scroll">
            <div className="gravity-calendar-weekdays">{["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map(day => <span key={day}>{day}</span>)}</div>
            <div className="gravity-calendar-grid">
              {cells.map(date => {
                const dateKey = fmt(date);
                const dayTasks = tasksByDate.get(dateKey) ?? [];
                const isToday = dateKey === todayKey;
                return <div key={dateKey} ref={isToday ? todayCellRef : undefined} className={cn("gravity-calendar-cell", !inWindow(date) && dayTasks.length === 0 && "is-outside", isToday && "is-today")}>
                  <div className="gravity-calendar-date"><time dateTime={dateKey} aria-current={isToday ? "date" : undefined}>{date.getDate() === 1 || dateKey === fmt(first) ? `${date.getMonth() + 1}月` : ""}<b>{date.getDate()}</b></time>{isToday ? <span>今天</span> : dayTasks.length > 0 ? <small>{dayTasks.length} 条</small> : null}</div>
                  <div className="gravity-calendar-events">{dayTasks.map(task => <TaskCanvasShortcut key={task.id} task={task} onOpen={workIds.has(task.id) ? undefined : onOpenCanvas}><button type="button" data-status={task.status} data-channel={task.channel} className="gravity-calendar-event" title={`${task.topic} · ${CHANNEL_LABELS[task.channel]} · ${STATUS_LABEL[task.status]}`} onClick={() => workIds.has(task.id) ? setOpenWorkId(task.id) : setSelectedTask(task)}><strong>{task.topic}</strong><span><ChannelIcon channel={task.channel} size={20}/><span>{CHANNEL_LABELS[task.channel]}</span><small>{STATUS_LABEL[task.status]}</small></span></button></TaskCanvasShortcut>)}</div>
                </div>;
              })}
            </div>
          </div>
          <footer className="gravity-calendar-footer"><span>点击任务查看详情 · 排期按本机日期显示</span><button type="button" onClick={() => setTab("board")}>{unscheduled.length ? `查看 ${unscheduled.length} 项未排期创作 →` : '进入任务看板 →'}</button></footer>
        </section>
      )}
    </div>
  );
}
