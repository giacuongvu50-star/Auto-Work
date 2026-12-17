import { useEffect, useRef, useState } from 'react';
import { Bot, Check, Loader2, Play, Wand2, X } from 'lucide-react';
import { buildGraphFromDirectorPlan, type DirectorPlan } from '@gravity/core';
import { canvasStore, useCanvasSelector, type FlowCanvasEdge, type FlowCanvasNode } from './canvasStore';

const STYLE_PRESETS = ['写实电影感', '高质感商业广告', '赛博科幻', '国风国潮', '漫剧短剧'];
const SHOT_COUNTS = [3, 4, 6];

export function DirectorAgentPanel({
  onApplied,
  onAfterApply,
}: {
  onApplied?: () => void;
  onAfterApply?: () => void;
}) {
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const [brief, setBrief] = useState('');
  const [style, setStyle] = useState(STYLE_PRESETS[0]);
  const [shotCount, setShotCount] = useState(3);
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9'>('9:16');
  const [continuityChain, setContinuityChain] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [plan, setPlan] = useState<DirectorPlan | null>(null);
  const planPreviewRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (plan) {
      requestAnimationFrame(() => {
        planPreviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  }, [plan]);

  const applyPlan = async (target: DirectorPlan, autoRun: boolean) => {
    const existing = canvasStore.getState().nodes;
    const origin =
      existing.length > 0
        ? { x: 80, y: Math.max(...existing.map((n) => n.position.y)) + 440 }
        : { x: 80, y: 110 };

    const graph = buildGraphFromDirectorPlan(target, origin, {
      aspectRatio,
      continuityChain,
    });
    canvasStore.addNodesAndEdges(
      graph.nodes as unknown as FlowCanvasNode[],
      graph.edges as unknown as FlowCanvasEdge[]
    );
    if (!canvasStore.getState().name || canvasStore.getState().name === '自由创作画布') {
      canvasStore.setName(target.title);
    }
    await canvasStore.flushSave();
    canvasStore.showToast(`已铺入「${target.title}」（${graph.nodes.length} 节点）`, 'success');
    onApplied?.();
    onAfterApply?.();

    if (autoRun && canvasId) {
      void window.gravity.canvas.runAll(canvasId);
    }
  };

  const handlePlan = async (autoRun: boolean) => {
    if (!brief.trim()) {
      canvasStore.showToast('请输入短视频创意简报', 'info');
      return;
    }
    setPlanning(true);
    try {
      const res = await window.gravity.canvas.directorPlan({
        brief: brief.trim(),
        style,
        shotCount,
      });
      setPlan(res);
      if (autoRun) {
        await applyPlan(res, true);
      } else {
        canvasStore.showToast('AI 导演已生成结构化分镜方案', 'success');
      }
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '导演规划失败', 'error');
    } finally {
      setPlanning(false);
    }
  };

  return (
    <div className="space-y-3.5">
      <div>
        <label className="mb-1.5 block text-[11px] font-medium text-[var(--gc-text-secondary)]">
          创意简报 / 剧情描述
        </label>
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={4}
          placeholder="例如：普通家庭客厅为妈妈拍生日合照，儿子每年掌镜总缺自己，最后妈妈接过相机让儿子站进爸爸臂弯…"
          className="gravity-canvas-field w-full resize-none p-2.5 text-xs leading-relaxed"
        />
      </div>

      <div>
        <label className="mb-1.5 block text-[11px] font-medium text-[var(--gc-text-secondary)]">视听风格</label>
        <div className="flex flex-wrap gap-1.5">
          {STYLE_PRESETS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStyle(s)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                style === s
                  ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                  : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text-secondary)] hover:border-[var(--primary)]/50'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[var(--gc-text-secondary)]">镜头数</label>
          <div className="flex gap-1">
            {SHOT_COUNTS.map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => setShotCount(cnt)}
                className={`flex-1 rounded-lg border py-1 text-xs font-medium ${
                  shotCount === cnt
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text-secondary)]'
                }`}
              >
                {cnt}镜
              </button>
            ))}
          </div>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[var(--gc-text-secondary)]">画幅</label>
          <div className="flex gap-1">
            {(['9:16', '16:9'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setAspectRatio(r)}
                className={`flex-1 rounded-lg border py-1 text-xs font-medium ${
                  aspectRatio === r
                    ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--accent-foreground)]'
                    : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text-secondary)]'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3 py-2 text-[11px]">
        <div>
          <div className="font-medium text-[var(--gc-text)]">尾帧接首帧连贯模式</div>
          <div className="text-[10px] text-[var(--gc-muted)]">自动抽前镜尾帧驱动下一镜首帧</div>
        </div>
        <input
          type="checkbox"
          checked={continuityChain}
          onChange={(e) => setContinuityChain(e.target.checked)}
          className="h-4 w-4 accent-[var(--primary)]"
        />
      </label>

      <div className="flex gap-2">
        <button
          type="button"
          disabled={planning || !brief.trim()}
          onClick={() => void handlePlan(true)}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-medium text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50"
        >
          {planning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
          一键规划并自动跑完
        </button>
        <button
          type="button"
          disabled={planning || !brief.trim()}
          onClick={() => void handlePlan(false)}
          className="flex items-center justify-center gap-1 rounded-xl border border-[var(--primary-border)] bg-[var(--primary-soft)] px-3 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:opacity-90 disabled:opacity-50"
        >
          <Wand2 className="h-3.5 w-3.5" />
          仅预览
        </button>
      </div>

      {plan && (
        <div
          ref={planPreviewRef}
          className="space-y-2.5 rounded-xl border border-[var(--primary-border)] bg-[var(--primary-soft)]/40 p-3"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--gc-text)]">
            <span>{plan.title}</span>
            <span className="text-[10px] font-medium text-[var(--primary)]">{plan.shots.length} 镜</span>
          </div>
          <div className="space-y-1.5">
            {plan.shots.map((sh, i) => (
              <div key={i} className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] p-2">
                <div className="text-[11px] font-medium text-[var(--gc-text)]">{sh.title}</div>
                <div className="mt-0.5 line-clamp-2 text-[10px] text-[var(--gc-muted)]">{sh.image_prompt}</div>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void applyPlan(plan, true)}
              className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
            >
              <Play className="h-3 w-3" />
              铺入并自动执行
            </button>
            <button
              type="button"
              onClick={() => void applyPlan(plan, false)}
              className="flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-3 py-1.5 text-xs text-[var(--gc-text)] hover:border-[var(--primary)]"
            >
              <Check className="h-3 w-3" />
              仅铺画布
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function DirectorAgentDrawer({
  isOpen,
  onClose,
  onApplied,
}: {
  isOpen: boolean;
  onClose: () => void;
  onApplied?: () => void;
}) {
  if (!isOpen) return null;

  return (
    <aside className="gravity-canvas-panel absolute bottom-3 left-3 top-3 z-20 flex w-[348px] flex-col overflow-hidden rounded-2xl">
      <header className="flex items-center justify-between border-b border-[var(--gc-border)] bg-[var(--primary-soft)]/50 px-4 py-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 text-[var(--primary)]" />
          <div>
            <div className="text-xs font-semibold text-[var(--gc-text)]">Gravity AI 导演编排</div>
            <div className="text-[10px] text-[var(--gc-muted)]">一句话自动搭好设定/分镜/视频/最终成片链</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
          aria-label="关闭 AI 导演"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        <DirectorAgentPanel onApplied={onApplied} onAfterApply={onClose} />
      </div>
    </aside>
  );
}
