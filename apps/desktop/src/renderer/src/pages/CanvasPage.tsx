import WebsiteReference from '@/components/WebsiteReference';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  Bot,
  Check,
  Clapperboard,
  Coffee,
  Copy,
  FileText,
  Film,
  Images,
  Layers,
  Loader2,
  Pencil,
  Play,
  Plus,
  Scissors,
  Search,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  Workflow,
  X,
} from 'lucide-react';
import {
  BUILTIN_WORKFLOW_BLUEPRINTS,
  type CanvasSummary,
} from '@gravity/core';
import '@/components/content/video/canvas/canvas-theme.css';
import {
  BLUEPRINT_META,
  CanvasBlueprintPreview,
  createScriptStarterGraph,
} from '@/components/content/video/canvas/CanvasBlueprintPreview';
import { parseCanvasWorkflowImportJson } from '@/components/content/video/canvas/canvasWorkflowIO';
import { fileUrl } from '@/lib/fileUrl';
import { alertDialog, confirmDialog } from '@/lib/uiDialog';
import { PageErrorBoundary } from '@/components/PageErrorBoundary';
import CanvasWorkspace from '@/components/content/video/canvas/CanvasWorkspace';

export interface CanvasTaskSeedRequest {
  taskId: string;
  taskTitle: string;
  channel?: string;
  brief: string;
  mode?: 'video' | 'photo_carousel';
  shotCount?: number;
  resumeId?: string;
  aspectRatio: string;
  nonce: number;
}

interface CanvasPageProps {
  initialCanvasId?: string | null;
  taskId?: string | null;
  seedRequest?: CanvasTaskSeedRequest | null;
  onClearSeed?: () => void;
  boundTasks?: Array<{ id: string; topic: string; channel?: string }>;
  onOpenBoundTask?: (taskId: string) => void;
  onNavigateReview?: () => void;
  onOpenSettings?: () => void;
  onWorkspaceModeChange?: (active: boolean) => void;
}

const EXAMPLE_PROMPTS = [
  {
    icon: 'images' as const,
    label: '小红书/抖音 4 图生活种草',
    brief: '生活助理记忆功能图文种草：第 1 图晨光玄关备用钥匙封面，第 2 图告别翻聊天记录焦虑，第 3 图手机电脑多端同步，第 4 图轻松生活桌面收尾',
    mode: 'photo_carousel' as const,
    style: '日系清新',
    aspectRatio: '3:4',
    shotCount: 4,
  },
  {
    icon: 'coffee' as const,
    label: '新品冷萃咖啡 15s 种草',
    brief: '一款精品冷萃咖啡新品开箱，清晨阳光桌面特写，冰块落杯与浓缩液融合，最后给出 15 秒高质感种草收尾',
    mode: 'video' as const,
    style: '高质感商业广告',
    aspectRatio: '9:16',
    shotCount: 3,
  },
  {
    icon: 'drama' as const,
    label: '都市职场反转短剧',
    brief: '深夜加班的年轻设计师意外收到神秘纸条，三镜起承转合呈现温情反转故事，暖冷光影对比',
    mode: 'video' as const,
    style: '写实电影感',
    aspectRatio: '9:16',
    shotCount: 3,
  },
  {
    icon: 'app' as const,
    label: 'AI 工具效率演示',
    brief: '痛点引入熬夜改方案的焦虑场景，切入桌面高效一键出图出片演示，高光节奏收尾引导试用',
    mode: 'video' as const,
    style: '轻快种草',
    aspectRatio: '9:16',
    shotCount: 3,
  },
  {
    icon: 'guofeng' as const,
    label: '国风茶饮四镜故事',
    brief: '东方美学新中式茶饮品牌短片，古风庭院晨雾、茶汤倾注慢镜头与现代年轻人举杯回眸',
    mode: 'video' as const,
    style: '国风美学',
    aspectRatio: '16:9',
    shotCount: 4,
  },
] as const;

function renderPromptIcon(kind: (typeof EXAMPLE_PROMPTS)[number]['icon']) {
  if (kind === 'images') return <Images className="h-3 w-3 text-purple-500" />;
  if (kind === 'coffee') return <Coffee className="h-3 w-3 text-amber-500" />;
  if (kind === 'drama') return <Clapperboard className="h-3 w-3 text-rose-500" />;
  if (kind === 'app') return <Smartphone className="h-3 w-3 text-sky-500" />;
  return <Sparkles className="h-3 w-3 text-emerald-500" />;
}

const BLUEPRINT_DOT_CLASS: Record<string, string> = {
  'builtin-short-drama': 'bg-purple-500',
  'builtin-product-promo': 'bg-rose-500',
  'builtin-sequence-grid': 'bg-amber-500',
  'builtin-photo-carousel': 'bg-emerald-500',
};

const BLUEPRINT_KIND_LABEL: Record<string, string> = {
  'builtin-short-drama': '短视频',
  'builtin-product-promo': '短视频',
  'builtin-sequence-grid': '分镜验证',
  'builtin-photo-carousel': '多图图文',
};

const STYLE_OPTIONS = ['写实电影感', '高质感商业广告', '轻快种草', '国风美学', '日系清新'] as const;
const RATIO_OPTIONS = [
  { value: '9:16', label: '9:16 竖屏' },
  { value: '3:4', label: '3:4 图文' },
  { value: '16:9', label: '16:9 横屏' },
  { value: '1:1', label: '1:1 方形' },
] as const;
const SHOT_OPTIONS = [3, 4, 6] as const;

export default function CanvasPage({
  initialCanvasId,
  taskId,
  seedRequest,
  onClearSeed,
  boundTasks = [],
  onOpenBoundTask,
  onNavigateReview,
  onOpenSettings,
  onWorkspaceModeChange,
}: CanvasPageProps) {
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(initialCanvasId ?? null);
  const [canvases, setCanvases] = useState<CanvasSummary[]>([]);
  const [templates, setTemplates] = useState<CanvasSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [websiteImageId,selectImage]=useState('');
  useEffect(()=>selectImage(''),[taskId]);
  const [quickBrief, setQuickBrief] = useState('');
  const [workflowMode, setWorkflowMode] = useState<'video' | 'photo_carousel'>('video');
  const [aspectRatio, setAspectRatio] = useState<string>('9:16');
  const [shotCount, setShotCount] = useState<number>(3);
  const [style, setStyle] = useState<string>('写实电影感');
  const [dispatchMode, setDispatchMode] = useState<'draft' | 'run' | null>(null);
  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'final' | 'draft'>('all');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameSaving, setRenameSaving] = useState(false);

  useEffect(() => {
    if (initialCanvasId) setActiveCanvasId(initialCanvasId);
  }, [initialCanvasId]);

  useEffect(() => {
    if (!seedRequest) return;
    setActiveCanvasId(seedRequest.resumeId ?? null);
    setWorkflowMode(seedRequest.mode ?? 'video');
    setShotCount(seedRequest.shotCount ?? 3);
    setQuickBrief(seedRequest.brief);
    if (seedRequest.aspectRatio) setAspectRatio(seedRequest.aspectRatio);
  }, [seedRequest]);

  useEffect(() => {
    onWorkspaceModeChange?.(Boolean(activeCanvasId));
    return () => onWorkspaceModeChange?.(false);
  }, [activeCanvasId, onWorkspaceModeChange]);

  const refresh = useCallback(async () => {
    if (!window.gravity?.canvas) return;
    setLoading(true);
    try {
      const [list, tpls] = await Promise.all([
        window.gravity.canvas.list(taskId ? { taskId } : undefined),
        window.gravity.canvas.list({ templatesOnly: true }),
      ]);
      setCanvases(list);
      setTemplates(tpls);
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    if (!activeCanvasId) void refresh();
  }, [activeCanvasId, refresh]);

  const handleCreateBlank = async (customName?: string) => {
    const created = await window.gravity.canvas.create({
      name: customName || (taskId ? '任务创作画布' : '自由创作画布'),
      taskId: taskId ?? null,
    });
    setActiveCanvasId(created.id);
  };

  const handleCreateWithScript = async () => {
    const graph = createScriptStarterGraph();
    const created = await window.gravity.canvas.create({
      name: taskId ? '脚本拆镜画布' : '脚本拆镜草稿',
      taskId: taskId ?? null,
      nodes: graph.nodes,
      edges: graph.edges,
    });
    setActiveCanvasId(created.id);
  };

  const handleImportWorkflowJson = async () => {
    try {
      const picked = await window.gravity.canvas.pickJsonFile();
      if (!picked) return;
      const parsed = parseCanvasWorkflowImportJson(picked.content, picked.fileName);
      const created = await window.gravity.canvas.create({
        name: parsed.name,
        taskId: taskId ?? null,
        nodes: parsed.nodes,
        edges: parsed.edges,
      });
      setActiveCanvasId(created.id);
    } catch (err) {
      await alertDialog(err instanceof Error ? err.message : '导入工作流失败', {
        title: '无法导入工作流 JSON',
      });
    }
  };

  const runQuickDispatch = async (autoRun: boolean) => {
    if (!quickBrief.trim() || dispatchMode !== null) return;
    setDispatchMode(autoRun ? 'run' : 'draft');
    try {
      const res = await window.gravity.canvas.dispatchAndRun({
        ...(taskId?{reuseTask:true,websiteImageId}:{}),
        brief: quickBrief.trim(),
        mode: workflowMode,
        style,
        shotCount,
        aspectRatio,
        taskId: taskId ?? null,
        autoRun,
      });
      setQuickBrief('');
      setActiveCanvasId(res.canvas.id);
    } catch(e){await alertDialog(String(e),{title:"创建画布失败"})} finally {
      setDispatchMode(null);
    }
  };

  const handleUseBuiltin = async (bpId: string) => {
    const bp = BUILTIN_WORKFLOW_BLUEPRINTS.find((b) => b.id === bpId);
    if (!bp) return;
    const graph = bp.build();
    const created = await window.gravity.canvas.create({
      name: bp.name,
      taskId: taskId ?? null,
      nodes: graph.nodes,
      edges: graph.edges,
    });
    setActiveCanvasId(created.id);
  };

  const startRename = (item: CanvasSummary) => {
    setRenamingId(item.id);
    setRenameDraft(item.name);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameDraft('');
  };

  const commitRename = async (item: CanvasSummary) => {
    const nextName = renameDraft.trim();
    if (!nextName || nextName === item.name) {
      cancelRename();
      return;
    }
    setRenameSaving(true);
    try {
      await window.gravity.canvas.update(item.id, { name: nextName });
      setCanvases((prev) => prev.map((c) => (c.id === item.id ? { ...c, name: nextName } : c)));
      setTemplates((prev) => prev.map((t) => (t.id === item.id ? { ...t, name: nextName } : t)));
      cancelRename();
      void refresh();
    } finally {
      setRenameSaving(false);
    }
  };

  const handleRemoveCanvas = async (c: CanvasSummary) => {
    const accepted = await confirmDialog(
      `确定要永久删除画布「${c.name}」（含 ${c.nodeCount} 个节点）吗？此操作不可撤销。`,
      {
        title: '删除画布',
        confirmLabel: '确认删除',
        cancelLabel: '取消',
        tone: 'danger',
      }
    );
    if (!accepted) return;
    await window.gravity.canvas.remove(c.id);
    if (renamingId === c.id) cancelRename();
    void refresh();
  };

  const handleRemoveTemplate = async (tpl: CanvasSummary) => {
    const accepted = await confirmDialog(
      `确定要永久删除自定义模板「${tpl.name}」吗？已有画布不受影响，但模板本身无法恢复。`,
      {
        title: '删除自定义模板',
        confirmLabel: '确认删除',
        cancelLabel: '取消',
        tone: 'danger',
      }
    );
    if (!accepted) return;
    await window.gravity.canvas.remove(tpl.id);
    if (renamingId === tpl.id) cancelRename();
    void refresh();
  };

  const filteredCanvases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return canvases.filter((c) => {
      if (statusFilter === 'final' && !c.finalAssetId) return false;
      if (statusFilter === 'draft' && c.finalAssetId) return false;
      if (q && !c.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [canvases, searchQuery, statusFilter]);

  if (activeCanvasId) {
    const activeSummary = canvases.find((c) => c.id === activeCanvasId);
    const activeTaskId = activeSummary?.taskId ?? seedRequest?.taskId ?? taskId ?? null;
    const matchedTask = activeTaskId
      ? boundTasks.find((t) => t.id === activeTaskId) ??
        (seedRequest && seedRequest.taskId === activeTaskId
          ? { id: seedRequest.taskId, topic: seedRequest.taskTitle, channel: seedRequest.channel }
          : null)
      : null;

    return (
      <div className="flex h-full min-h-0 w-full flex-1 flex-col">
        <PageErrorBoundary
          resetKey={activeCanvasId}
          scopeLabel="创作画布"
          onGoHome={() => setActiveCanvasId(null)}
          homeLabel="返回画布列表"
        >
          <CanvasWorkspace
            canvasId={activeCanvasId}
            onBack={() => setActiveCanvasId(null)}
            onNavigateReview={onNavigateReview}
            onOpenSettings={onOpenSettings}
            boundTask={matchedTask}
            onOpenBoundTask={onOpenBoundTask}
          />
        </PageErrorBoundary>
      </div>
    );
  }

  const isEmptyState = !loading && canvases.length === 0;

  return (
    <div className="h-full min-h-0 w-full flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-6xl flex-col justify-center gap-6 px-6 py-6 lg:py-8">
        {/* 顶部工具标题栏 */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-purple-600/18 to-indigo-500/12 text-purple-600 ring-1 ring-purple-500/25 shadow-xs dark:text-purple-300">
              <Workflow className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">创作画布</h1>
              <p className="mt-0.5 text-xs text-muted-foreground">
                节点式图文与视频创作台：多图套图、分镜视频、尾帧接续、一键送审
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleImportWorkflowJson()}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-border/90 bg-card/85 px-3 text-xs font-medium text-foreground shadow-2xs backdrop-blur-md transition-all hover:-translate-y-0.5 hover:border-purple-500/45 hover:bg-card"
            >
              <Upload className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              导入工作流
            </button>
            <button
              type="button"
              onClick={() => void handleCreateWithScript()}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-border/90 bg-card/85 px-3 text-xs font-medium text-foreground shadow-2xs backdrop-blur-md transition-all hover:-translate-y-0.5 hover:border-purple-500/45 hover:bg-card"
            >
              <FileText className="h-3.5 w-3.5 text-purple-500" />
              导入脚本起稿
            </button>
            <button
              type="button"
              onClick={() => void handleCreateBlank()}
              className="flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground shadow-sm transition-all hover:-translate-y-0.5 hover:opacity-95"
            >
              <Plus className="h-4 w-4" />
              新建空白画布
            </button>
          </div>
        </header>

        {/* Hero AI 导演灵感主舞台 */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runQuickDispatch(true);
          }}
          className="gravity-hub-hero flex flex-col gap-3.5 rounded-3xl p-5 lg:p-6"
        >
          {seedRequest && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-700 dark:text-emerald-200">
              <span>
                正在为任务「<strong>{seedRequest.taskTitle}</strong>」准备画布 · 创建后将自动绑定该任务并在送审时回写
              </span>
              <div className="flex items-center gap-2">
                {onOpenBoundTask && (
                  <button
                    type="button"
                    onClick={() => onOpenBoundTask(seedRequest.taskId)}
                    className="underline underline-offset-2 hover:opacity-80"
                  >
                    返回原任务
                  </button>
                )}
                {onClearSeed && (
                  <button
                    type="button"
                    onClick={onClearSeed}
                    className="rounded px-1.5 py-0.5 text-[11px] hover:bg-emerald-500/15"
                  >
                    取消绑定
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <div
                className="inline-flex rounded-xl border border-border/80 bg-card/75 p-0.5 text-xs shadow-2xs"
                role="group"
                aria-label="创作形态"
              >
                <button
                  type="button"
                  aria-pressed={workflowMode === 'video'}
                  onClick={() => {
                    setWorkflowMode('video');
                    if (aspectRatio === '3:4') setAspectRatio('9:16');
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-all ${
                    workflowMode === 'video'
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Film className="h-3.5 w-3.5" />
                  短视频
                </button>
                <button
                  type="button"
                  aria-pressed={workflowMode === 'photo_carousel'}
                  onClick={() => {
                    setWorkflowMode('photo_carousel');
                    if (aspectRatio === '9:16') setAspectRatio('3:4');
                    if (shotCount === 3) setShotCount(4);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-all ${
                    workflowMode === 'photo_carousel'
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Images className="h-3.5 w-3.5" />
                  多图图文
                </button>
              </div>
              <span className="hidden items-center gap-1.5 text-xs text-muted-foreground md:inline-flex">
                <Bot className="h-3.5 w-3.5 text-purple-500" />
                {workflowMode === 'photo_carousel'
                  ? 'AI 自动拆解风格基准、封面主图与多张内页配图'
                  : 'AI 自动拆解角色、场景、分镜图与视频连线'}
              </span>
            </div>
            <span className="hidden text-[11px] text-muted-foreground lg:inline">
              ⌘ / Ctrl + Enter 快速建草稿
            </span>
          </div>

          {taskId&&<WebsiteReference value={websiteImageId} onChange={selectImage}/>}
          <textarea
            rows={3}
            value={quickBrief}
            onChange={(e) => setQuickBrief(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && quickBrief.trim()) {
                e.preventDefault();
                void runQuickDispatch(false);
              }
            }}
            placeholder={
              workflowMode === 'photo_carousel'
                ? '输入一句多图图文创意，例如：小红书/抖音 4 图生活效率种草，封面展示玄关备用钥匙收纳，内页对比日常翻记录痛点与多端同步…'
                : '输入一句短视频创意，例如：一款极简桌面咖啡机的清晨 15 秒种草短片，先展示手冲磨豆特写，再展示蒸汽萃取与温暖收尾…'
            }
            className="gravity-hub-textarea w-full"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="画面比例"
                value={aspectRatio}
                onChange={(e) => {
                  const next = e.target.value;
                  setAspectRatio(next);
                  if (next === '3:4') {
                    setWorkflowMode('photo_carousel');
                  }
                }}
                className="gravity-hub-select"
              >
                {RATIO_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                aria-label={workflowMode === 'photo_carousel' ? '配图张数' : '镜头数量'}
                value={shotCount}
                onChange={(e) => setShotCount(Number(e.target.value))}
                className="gravity-hub-select"
              >
                {SHOT_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {workflowMode === 'photo_carousel' ? `${n} 张配图` : `${n} 个镜头`}
                  </option>
                ))}
              </select>
              <select
                aria-label="画面风格"
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                className="gravity-hub-select"
              >
                {STYLE_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2">
              <button
                type="button"
                disabled={!quickBrief.trim() || dispatchMode !== null}
                onClick={() => void runQuickDispatch(false)}
                className="gravity-hub-draft-btn flex h-9 items-center justify-center gap-1.5 rounded-xl px-3.5 text-xs font-medium transition-all disabled:opacity-45"
                title="只生成节点草稿与提示词，不立即触发付费生图/生视频（⌘/Ctrl + Enter）"
              >
                {dispatchMode === 'draft' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                仅建画布草稿
              </button>
              <button
                type="submit"
                disabled={!quickBrief.trim() || dispatchMode !== null}
                className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-medium text-white shadow-sm transition-all hover:bg-emerald-500 disabled:opacity-45"
              >
                {dispatchMode === 'run' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                一键建画布并执行
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/50 pt-3">
            <span className="mr-0.5 text-[11px] font-medium text-muted-foreground">灵感示例：</span>
            {EXAMPLE_PROMPTS.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  setQuickBrief(item.brief);
                  setWorkflowMode(item.mode);
                  setStyle(item.style);
                  setAspectRatio(item.aspectRatio);
                  setShotCount(item.shotCount);
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-border/75 bg-card/75 px-2.5 py-1 text-[11px] text-muted-foreground transition-all hover:border-purple-500/45 hover:bg-purple-500/10 hover:text-foreground"
              >
                {renderPromptIcon(item.icon)}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </form>

        {/* 加载中或已有画布时展示「我的画布」；0 画布时收起大虚线空框，把中区让给蓝图 */}
        {(loading || canvases.length > 0) && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                <Layers className="h-4 w-4 text-purple-500" />
                我的画布 ({filteredCanvases.length === canvases.length ? canvases.length : `${filteredCanvases.length}/${canvases.length}`})
              </h2>

              {!loading && canvases.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      aria-label="搜索画布"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="搜索画布名称…"
                      className="h-8 w-44 rounded-lg border border-border bg-card/80 pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary/60 focus:outline-none sm:w-52"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        aria-label="清空搜索"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center rounded-lg border border-border bg-card/75 p-0.5 text-[11px]" role="group" aria-label="画布状态筛选">
                    {(
                      [
                        { id: 'all', label: '全部' },
                        { id: 'final', label: '已出成片' },
                        { id: 'draft', label: '草稿' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setStatusFilter(opt.id)}
                        className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                          statusFilter === opt.id
                            ? 'bg-primary text-primary-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {loading ? (
              <div className="flex items-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                加载画布列表…
              </div>
            ) : filteredCanvases.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border/80 bg-card/50 px-4 py-4 text-xs text-muted-foreground">
                <span>没有找到符合当前筛选条件的画布。</span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                  }}
                  className="rounded-md border border-border bg-card px-2.5 py-1 font-medium text-foreground hover:bg-muted"
                >
                  重置筛选
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {filteredCanvases.map((c) => {
                  const showCover = Boolean(c.coverUrl && !failedCovers[c.id]);
                  const isRenaming = renamingId === c.id;
                  return (
                  <div
                    key={c.id}
                    onClick={() => {
                      if (!isRenaming) setActiveCanvasId(c.id);
                    }}
                    className="gravity-hub-card group flex cursor-pointer flex-col justify-between rounded-2xl p-3.5"
                  >
                    <div>
                      <div className="relative mb-3 aspect-[16/10] w-full overflow-hidden rounded-xl border border-border/70 bg-muted/40">
                        {showCover ? (
                          <>
                            <img
                              src={/^(https?:|data:|blob:|file:)/i.test(c.coverUrl!) ? c.coverUrl! : fileUrl(c.coverUrl!)}
                              alt={`${c.name} 封面`}
                              onError={() => setFailedCovers((prev) => ({ ...prev, [c.id]: true }))}
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                            />
                            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/50 via-black/15 to-transparent" />
                          </>
                        ) : (
                          <CanvasBlueprintPreview blueprintId="custom" />
                        )}
                        <div className="pointer-events-none absolute right-2 top-2">
                          {c.finalAssetId ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/90 px-2 py-0.5 text-[10px] font-medium text-white shadow-xs backdrop-blur-sm">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-200" />
                              已出成片
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/85 px-2 py-0.5 text-[10px] font-medium text-muted-foreground backdrop-blur-sm">
                              草稿
                            </span>
                          )}
                        </div>
                        <div className="pointer-events-none absolute bottom-2 left-2">
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums backdrop-blur-sm ${
                              showCover
                                ? 'bg-black/50 text-white/95'
                                : 'border border-border/70 bg-background/85 text-muted-foreground'
                            }`}
                          >
                            {c.nodeCount} 节点 · {c.edgeCount} 连线
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        {isRenaming ? (
                          <div className="flex min-w-0 flex-1 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="text"
                              aria-label="画布新名称"
                              autoFocus
                              value={renameDraft}
                              disabled={renameSaving}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void commitRename(c);
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  cancelRename();
                                }
                              }}
                              className="h-7 min-w-0 flex-1 rounded-md border border-primary/60 bg-background px-2 text-xs font-medium text-foreground focus:outline-none"
                            />
                            <button
                              type="button"
                              aria-label="保存画布名称"
                              disabled={renameSaving}
                              onClick={() => void commitRename(c)}
                              className="rounded-md p-1 text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-300"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="取消重命名"
                              disabled={renameSaving}
                              onClick={cancelRename}
                              className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="truncate text-sm font-semibold tracking-tight">{c.name}</span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                        更新于 {new Date(c.updatedAt).toLocaleString()}
                      </div>
                    </div>
                    <div
                      className="mt-3 flex items-center justify-between border-t border-border/60 pt-2.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveCanvasId(c.id)}
                        className="flex items-center gap-1 text-xs font-medium text-purple-600 hover:underline dark:text-purple-300"
                      >
                        继续编辑
                        <ArrowRight className="h-3 w-3" />
                      </button>
                      <div className="flex items-center gap-1 opacity-60 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={() => startRename(c)}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          title="重命名画布"
                          aria-label={`重命名画布 ${c.name}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await window.gravity.canvas.duplicate(c.id);
                            void refresh();
                          }}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          title="复制画布"
                          aria-label={`复制画布 ${c.name}`}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveCanvas(c)}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-red-500/15 hover:text-red-500"
                          title="删除画布"
                          aria-label={`删除画布 ${c.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* 精选工作流蓝图 + 我的模板 */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles className="h-4 w-4 text-amber-500" />
              {templates.length > 0 ? '精选工作流蓝图与我的模板' : '精选工作流蓝图'}
            </h2>
            {isEmptyState && (
              <span className="text-xs text-muted-foreground">
                我的画布 (0) · 选择下方蓝图或在上方输入创意即可创建第一张画布
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {BUILTIN_WORKFLOW_BLUEPRINTS.map((bp) => {
              const meta = BLUEPRINT_META[bp.id];
              return (
                <button
                  key={bp.id}
                  type="button"
                  onClick={() => void handleUseBuiltin(bp.id)}
                  className="gravity-hub-card group flex flex-col justify-between rounded-2xl p-4 text-left"
                >
                  <div className="w-full">
                    <CanvasBlueprintPreview blueprintId={bp.id} />

                    <div className="mt-3.5 flex items-center justify-between gap-2">
                      <span className="gravity-hub-tag inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-medium">
                        <span className={`h-1.5 w-1.5 rounded-full ${BLUEPRINT_DOT_CLASS[bp.id] ?? 'bg-purple-500'}`} />
                        {BLUEPRINT_KIND_LABEL[bp.id] ?? '通用'} · {bp.tag}
                      </span>
                      {meta && (
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                          {meta.nodeCountLabel} · {meta.ratioLabel}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 text-sm font-semibold tracking-tight">{bp.name}</div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {bp.description}
                    </p>
                  </div>

                  <div className="mt-4 flex w-full items-center justify-between border-t border-border/60 pt-3">
                    <span className="truncate pr-2 text-[11px] text-muted-foreground">
                      {meta?.featureLabel ?? '标准预设'}
                    </span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary transition-transform group-hover:translate-x-0.5">
                      使用此蓝图
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </button>
              );
            })}

            {templates.map((tpl) => {
              const isRenaming = renamingId === tpl.id;
              return (
                <div
                  key={tpl.id}
                  onClick={async () => {
                    if (isRenaming) return;
                    const inst = await window.gravity.canvas.fromTemplate(tpl.id, {
                      taskId: taskId ?? null,
                    });
                    setActiveCanvasId(inst.id);
                  }}
                  className="gravity-hub-card group flex cursor-pointer flex-col justify-between rounded-2xl p-4 text-left"
                >
                  <div className="w-full">
                    <CanvasBlueprintPreview blueprintId="custom" />
                    <div className="mt-3.5 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-300">
                        <Bookmark className="h-2.5 w-2.5" />
                        自定义模板
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {tpl.nodeCount} 节点 · {tpl.edgeCount} 连线
                      </span>
                    </div>
                    {isRenaming ? (
                      <div className="mt-2 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="text"
                          aria-label="模板新名称"
                          autoFocus
                          value={renameDraft}
                          disabled={renameSaving}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitRename(tpl);
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelRename();
                            }
                          }}
                          className="h-7 min-w-0 flex-1 rounded-md border border-primary/60 bg-background px-2 text-xs font-medium text-foreground focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label="保存模板名称"
                          disabled={renameSaving}
                          onClick={() => void commitRename(tpl)}
                          className="rounded-md p-1 text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-300"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="取消重命名模板"
                          disabled={renameSaving}
                          onClick={cancelRename}
                          className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="mt-2 truncate text-sm font-semibold">{tpl.name}</div>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                      复用你保存的节点编排结构与参数配置
                    </p>
                  </div>
                  <div
                    className="mt-4 flex w-full items-center justify-between border-t border-border/60 pt-3"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        const inst = await window.gravity.canvas.fromTemplate(tpl.id, {
                          taskId: taskId ?? null,
                        });
                        setActiveCanvasId(inst.id);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 hover:underline dark:text-emerald-300"
                    >
                      以此模板开画布
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => startRename(tpl)}
                        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                        title="重命名模板"
                        aria-label={`重命名模板 ${tpl.name}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveTemplate(tpl)}
                        className="rounded-md p-1.5 text-muted-foreground hover:bg-red-500/15 hover:text-red-500"
                        title="删除模板"
                        aria-label={`删除模板 ${tpl.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 空态轻量收底：其他 3 种起步方式，彻底消除大屏底部空洞 */}
        {isEmptyState && (
          <section className="space-y-2.5 pt-1" aria-label="其他起步方式">
            <h2 className="text-xs font-medium text-muted-foreground">或者按你的习惯直接开始</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <button
                type="button"
                onClick={() => void handleCreateBlank()}
                className="gravity-hub-starter flex items-center gap-3 rounded-xl px-4 py-3.5 text-left"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Plus className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold">空白画布自由拼装</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    从零拖入生图、生视频与分镜节点自由连线
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </button>

              <button
                type="button"
                onClick={() => void handleCreateWithScript()}
                className="gravity-hub-starter flex items-center gap-3 rounded-xl px-4 py-3.5 text-left"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-purple-500/12 text-purple-500">
                  <FileText className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold">贴入脚本 AI 一键拆镜</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    把现成口播或分镜文案放进脚本卡，自动铺 4 分区
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </button>

              <button
                type="button"
                onClick={() => void handleCreateBlank('本地剪辑工作台')}
                className="gravity-hub-starter flex items-center gap-3 rounded-xl px-4 py-3.5 text-left"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                  <Scissors className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold">本地离线剪辑工具箱</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    进入画布免费使用裁剪、截断、抽音轨与片头卡片
                  </div>
                </div>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
