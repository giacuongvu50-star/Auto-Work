import { TaskCanvasShortcut } from "@/components/plan/TaskCanvasShortcut";
import { useCallback, useEffect, useMemo, useState } from "react";
import { alertDialog, confirmDialog } from "@/lib/uiDialog";
import type { Plan, PlanTask } from "@gravity/core";
import { channelLabel, TASK_STATUS_LABELS } from "@gravity/core";
import { ArrowUpRight, CalendarDays, Columns3, Eraser, Loader2, Plus, RotateCw } from "lucide-react";
import UsageGuide from "@/components/plan/UsageGuide";
import ContentFormatMark from "@/components/plan/ContentFormatMark";
import NewPlanTaskForm from "@/components/plan/NewPlanTaskForm";
import TaskDetail from "@/components/plan/TaskDetail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import ChannelIcon from "@/components/layout/ChannelIcon";
import "./plan-board.css";

interface PlanBundle {
  plan: Plan;
  tasks: PlanTask[];
}

type View = "board" | "calendar";

const BOARD_COLUMNS: { key: string; label: string; statuses: PlanTask["status"][] }[] = [
  { key: "todo", label: "待生成", statuses: ["todo", "generating"] },
  { key: "review", label: "待审核", statuses: ["review"] },
  { key: "ready", label: "待发布", statuses: ["ready"] },
  { key: "published", label: "已发布", statuses: ["published"] },
  { key: "skipped", label: "已跳过", statuses: ["skipped"] },
];

function TaskCard({ task, onClick }: { task: PlanTask; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-channel={task.channel}
      className="gravity-plan-task-card w-full rounded-lg border border-border bg-card p-2.5 text-left shadow-sm"
    >
      <div className="gravity-plan-task-channel text-xs text-muted-foreground">
        <ChannelIcon channel={task.channel} size={38}/>
        <span>{channelLabel(task.channel)}</span><time dateTime={task.date}>{task.date.slice(5)}</time>
        {task.status === "generating" && <Loader2 className="ml-auto size-3 animate-spin" />}
      </div>
      <p className="mt-1.5 line-clamp-2 text-sm">{task.topic}</p>
      <div className="gravity-plan-task-footer"><ContentFormatMark format={task.format}/><p className="mt-1 text-[11px] text-muted-foreground">{task.goal}</p><ArrowUpRight size={15} aria-hidden="true" className="gravity-plan-task-open"/></div>
    </button>
  );
}

export default function PlanBoard({ embedded = false, onOpenTask, onOpenCanvas }: { onOpenCanvas?: (task: PlanTask) => void; embedded?: boolean; onOpenTask?: (task: PlanTask) => void } = {}) {
  const [bundle, setBundle] = useState<PlanBundle | null>(null);
  const [view, setView] = useState<View>("board");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // 评审 §3 段"清理任务":清空所有任务(plan 保留)
  const [clearing, setClearing] = useState(false);
  const [newTaskOpen, setNewTaskOpen] = useState(false);


  const load = useCallback(async () => {
    const data = (await window.gravity.plan.get()) as PlanBundle | null;
    setBundle(data);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
    const off = window.gravity.plan.onEvent(() => void load());
    const refresh = () => { void load().catch(() => {}); };
    const offPublish = window.gravity.publish.subscribe(refresh);
    window.addEventListener("focus", refresh);
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 10_000);
    return () => { off(); offPublish(); window.removeEventListener("focus", refresh); clearInterval(timer); };
  }, [load]);

  /** 清空当前 plan 的所有任务。plan 本身保留(可重生成),任务全删。
   *  不可撤销(任务数据 hard delete),所以要 confirm 二次确认。 */
  const clearAllTasks = useCallback(async () => {
    if (!bundle) return;
    const confirmed = await confirmDialog(
      `确定清空当前计划的全部 ${bundle.tasks.length} 条任务?\n\n` +
        `计划本身会保留,你可以之后重新生成任务。该操作不可撤销。`,
    );
    if (!confirmed) return;
    setClearing(true);
    try {
      await window.gravity.plan.clearTasks(bundle.plan.id);
      // 后端会发 plan:event → load() 自动触发
    } catch (err) {
      console.error(`[gravity] 清空任务失败:`, err);
      await alertDialog(`清空任务失败:${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setClearing(false);
    }
  }, [bundle]);

  /**
   * Dogfooding 反馈(2026-09-10):用户清空任务后,PlanBoard 显示「0 条任务」+ 空列表,
   * 但 agent LLM 上下文里 planBundle 仍存在(plan 实体未删),提示「已生成(0 条任务)」,
   * agent 回复「已存在」,用户在 chat 页和 PlanBoard 之间看到的状态对不上,体验断片。
   *
   * 修:tasks.length === 0 时给一个明确的「plan 在 / 任务空 / 重新生成」空状态卡,
   * 显式跟「没有 plan」区分。点击「重新生成任务」调 workbench:recompute-plan
   * (LLM 走完落库 + emit plan:event changed → load() 自动刷新),
   * 不需要回到 chat 页触发。
   * 与本页其他操作的耦合:RecomputeIndicator(全屏浮动)会接管 running / error 显示,
   * 这里只触发 fire-and-forget,错误情况用户在 RecomputeIndicator 看到。 */
  const [regenerating, setRegenerating] = useState(false);
  const regenerate = useCallback(async () => {
    setRegenerating(true);
    try {
      await window.gravity.workbench.recomputePlan();
    } catch (err) {
      console.error(`[gravity] 重新生成计划失败:`, err);
      await alertDialog(`重新生成失败:${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRegenerating(false);
    }
  }, []);
  // recompute 完成后 RecomputeIndicator 把 status 置 null,此时关掉本地 loading,
  // 避免「主进程已成功 / 本地 loading 还在转」的不一致
  // useEffect 监听 onStatusChange 不在当前 preload 暴露,改用 plan:event 反推:
  // 收到 plan:event → load() 会跑,任务列表更新(>0)即视为成功;否则保持 loading 由 RecomputeIndicator 兜底
  useEffect(() => {
    if (regenerating && bundle && bundle.tasks.length > 0) setRegenerating(false);
  }, [regenerating, bundle]);

  const selected = useMemo(
    () => bundle?.tasks.find((t) => t.id === selectedId) ?? null,
    [bundle, selectedId],
  );


  if (!loaded) return null;

  if (!bundle) {
    return (
      <div className="flex h-full flex-col gap-4 p-5">
        <UsageGuide />
        <p className="max-w-sm text-center text-sm text-muted-foreground">
          还没有 执行计划。
          <br />
          回工作台点「创建/定制计划」，把已经聊定的方向变成安排。
        </p>
      </div>
    );
  }

  const { plan, tasks } = bundle;
  const skipped = tasks.filter((t) => t.status === "skipped").length;

  if (selected) return <TaskDetail key={selected.id} task={selected} onClose={() => setSelectedId(null)} onChanged={() => void load()} onTaskReplaced={setSelectedId} />;

  return (
    <div className="gravity-plan-board flex h-full flex-col">
      {!embedded && <div className="max-h-[50vh] overflow-auto px-5 pt-3"><UsageGuide /></div>}
      <div className="flex items-center gap-3 border-b border-border px-5 py-3">
        <div>
          <div className="text-sm font-semibold">每周执行安排</div>
          <div className="text-xs text-muted-foreground">
            {plan.startDate} 起 · {tasks.length} 条任务{skipped ? ` · 已跳过 ${skipped}` : ""}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {!newTaskOpen && <Button size="sm" variant="outline" onClick={() => setNewTaskOpen(true)} className="text-xs">
            <Plus className="size-3.5" />新增任务
          </Button>}
          {tasks.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void clearAllTasks()}
              disabled={clearing}
              className="text-xs"
              title="清空所有任务(plan 保留,之后可重生成)"
            >
              {clearing ? <Loader2 className="size-3.5 animate-spin" /> : <Eraser className="size-3.5" />}
              清空任务
            </Button>
          )}
          <div className="flex rounded-lg border border-border p-0.5">
            {(
              [
                { key: "board", label: "看板", icon: Columns3 },
                { key: "calendar", label: "日历", icon: CalendarDays },
              ] as const
            ).map((v) => (
              <button
                key={v.key}
                onClick={() => setView(v.key)}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs",
                  view === v.key ? "bg-secondary font-medium" : "text-muted-foreground",
                )}
              >
                <v.icon className="size-3.5" />
                {v.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {plan.rationale && (
        <p className="selectable border-b border-border bg-muted/40 px-5 py-2 text-xs text-muted-foreground">
          {plan.rationale}
        </p>
      )}

      {newTaskOpen && <NewPlanTaskForm initialTask={tasks.find(task => task.status !== 'skipped')}
        onCancel={() => setNewTaskOpen(false)} onCreated={task => {
          setNewTaskOpen(false);
          setBundle(current => current ? {...current,tasks:[...current.tasks.filter(t => t.id !== task.id),task]} : current);
          if (onOpenTask) onOpenTask(task); else setSelectedId(task.id);
        }}/>}

      {/* Dogfooding 反馈:plan 存在但 tasks 已被清空时,给明确的「空状态」卡,不再只显示
       *  header 「0 条任务」+ 空列表(让用户误以为「没有计划」)。这里强调 plan 还在,
       *  一键重新生成任务比回 chat 页触发更直接。 */}
      {tasks.length === 0 && (
        <div className="m-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="font-medium">执行计划存在,但任务已被清空</div>
          <p className="mt-1 text-xs leading-5 text-amber-800/90">
            计划本身保留，可重新生成任务。也可以回工作台点「创建/定制计划」。
          </p>
          <div className="mt-3 flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void regenerate()}
              disabled={regenerating}
              className="border-amber-300 bg-white hover:bg-amber-100"
            >
              {regenerating ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCw className="size-3.5" />}
              重新生成任务
            </Button>
            <span className="text-[11px] text-amber-800/80">
              进度由右下角 RecomputeIndicator 显示,完成后本页自动刷新
            </span>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {view === "board" ? (
          <div className="gravity-live-task-board">
            {BOARD_COLUMNS.map((col) => {
              const colTasks = tasks.filter((t) => col.statuses.includes(t.status));
              return (
                <div key={col.key} data-status={col.key} className="gravity-live-task-column">
                  <div className="mb-2 flex items-center justify-between px-1">
                    <span className="text-xs font-medium">{col.label}</span>
                    <Badge variant="secondary">{colTasks.length}</Badge>
                  </div>
                  <div className="gravity-live-task-scroll">
                    {colTasks.map((task) => (
                      <TaskCanvasShortcut key={task.id} task={task} onOpen={onOpenCanvas}><TaskCard task={task} onClick={() => onOpenTask ? onOpenTask(task) : setSelectedId(task.id)} /></TaskCanvasShortcut>
                    ))}
                    {colTasks.length === 0 && (
                      <p className="px-1 pt-2 text-center text-[11px] text-muted-foreground">暂无</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid min-w-[832px] grid-cols-7 gap-2">
            {Array.from({ length: Math.max(plan.days, ...tasks.map(t => Math.round((Date.parse(t.date)-Date.parse(plan.startDate))/86400000)+1)) }, (_, i) => {
              const d = new Date(`${plan.startDate}T00:00:00`);
              d.setDate(d.getDate() + i);
              const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
              const dayTasks = tasks.filter((t) => t.date === dateStr);
              const weekday = "日一二三四五六"[d.getDay()];
              return (
                <div key={i} className="min-h-24 rounded-lg border border-border p-2">
                  <div className="flex items-baseline justify-between text-[11px] text-muted-foreground">
                    <span>D{i + 1}</span>
                    <span>
                      {dateStr.slice(5)} 周{weekday}
                    </span>
                  </div>
                  <div className="mt-1.5 space-y-1">
                    {dayTasks.map((task) => (
                      <TaskCanvasShortcut key={task.id} task={task} onOpen={onOpenCanvas}>
                      <button data-channel={task.channel}
                        onClick={() => onOpenTask ? onOpenTask(task) : setSelectedId(task.id)}
                        className={cn(
                          "gravity-plan-calendar-task w-full rounded-md px-1.5 py-1 text-left text-xs leading-tight hover:bg-accent",
                          task.status === "skipped" && "line-through opacity-50",
                        )}
                        title={`${task.topic}(${TASK_STATUS_LABELS[task.status]})`}
                      >
                        <ChannelIcon channel={task.channel} size={20}/>
                        <span className="gravity-plan-calendar-topic">{task.topic}</span>
                      </button></TaskCanvasShortcut>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>


    </div>
  );
}
