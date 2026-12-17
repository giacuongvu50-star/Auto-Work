import { useState } from 'react';
import { Handle, NodeResizer, NodeToolbar, Position, type NodeProps } from '@xyflow/react';
import {
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Play,
  Scissors,
  Sparkles,
  StickyNote as StickyNoteIcon,
  Upload,
  Volume2,
  Wand2,
} from 'lucide-react';
import {
  buildGraphFromDirectorPlan,
  createNodeId,
  PORT_COLORS,
  type CanvasAccentTone,
  type CanvasNodeData,
} from '@gravity/core';
import { SCRIPT_PROMPT_STARTERS } from '../canvasPresets';
import { canvasStore, useCanvasSelector, type FlowCanvasNode } from '../canvasStore';
import { toPreviewSrc, useIsSingleSelected } from './nodeShared';

export function PromptNode({ id, data, selected }: NodeProps) {
  const isSingleSelected = useIsSingleSelected(selected);
  const cardData = (data ?? {}) as CanvasNodeData;
  const isScriptCard = cardData.ref_type === 'script';
  const [breakingDown, setBreakingDown] = useState(false);

  const handleBreakdownToStoryboard = async () => {
    const brief = (cardData.text ?? '').trim();
    if (!brief) {
      canvasStore.showToast('请先输入脚本内容或点击上方快捷模板', 'info');
      return;
    }
    if (breakingDown || !window.gravity?.canvas?.directorPlan) return;
    setBreakingDown(true);
    try {
      const plan = await window.gravity.canvas.directorPlan({
        brief,
        style: '写实电影感',
        shotCount: 3,
      });
      const self = canvasStore.getState().nodes.find((n) => n.id === id);
      const origin = {
        x: Math.round((self?.position.x ?? 80) + 340),
        y: Math.round(self?.position.y ?? 110),
      };
      const graph = buildGraphFromDirectorPlan(plan, origin, {
        aspectRatio: '9:16',
        continuityChain: false,
      });
      canvasStore.addNodesAndEdges(
        graph.nodes as unknown as FlowCanvasNode[],
        graph.edges as unknown as import('../canvasStore').FlowCanvasEdge[]
      );
      await canvasStore.flushSave();
      canvasStore.showToast(`已从脚本拆出「${plan.title}」（${graph.nodes.length} 节点）`, 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : 'AI 拆镜失败', 'error');
    } finally {
      setBreakingDown(false);
    }
  };

  const spawnDownstream = (targetType: 'ImageGenNode' | 'VideoGenNode') => {
    const self = canvasStore.getState().nodes.find((n) => n.id === id);
    const baseX = (self?.position.x ?? 120) + 330;
    const baseY = self?.position.y ?? 120;
    const textVal = (cardData.text ?? '').trim();
    const newNode: FlowCanvasNode =
      targetType === 'ImageGenNode'
        ? {
            id: createNodeId('imagegen'),
            type: 'ImageGenNode',
            position: { x: baseX, y: baseY },
            data: {
              snapshot: { name: `${cardData.snapshot?.name || '提示词'} · 画面` },
              params: { prompt: textVal, model: 'image-01', aspect_ratio: '9:16' },
              versions: [],
            },
          }
        : {
            id: createNodeId('videogen'),
            type: 'VideoGenNode',
            position: { x: baseX, y: baseY },
            data: {
              snapshot: { name: `${cardData.snapshot?.name || '提示词'} · 视频` },
              params: { prompt: textVal, model: 'MiniMax-H3', duration_seconds: 6, aspect_ratio: '9:16' },
              versions: [],
            },
          };
    canvasStore.insertLinkedNode(id, newNode, 'prompt', 'text');
    canvasStore.showToast(
      targetType === 'ImageGenNode' ? '已衍生下游生图节点并连线' : '已衍生下游生视频节点并连线',
      'success'
    );
  };

  return (
    <div
      className={`gravity-canvas-card w-[256px] rounded-2xl border ${
        selected ? 'border-amber-500 ring-2 ring-amber-500/25' : 'hover:border-amber-500/50'
      }`}
    >
      <Handle
        id="text"
        type="source"
        position={Position.Right}
        className={`!h-3 !w-3 !border-2 ${PORT_COLORS.text.border} ${PORT_COLORS.text.bg}`}
      />
      <header
        className={`flex items-center justify-between gap-1.5 rounded-t-2xl border-b border-[var(--gc-border)] px-3 py-2 text-[11px] font-semibold text-[var(--gc-text)] ${
          isScriptCard ? 'bg-[var(--primary-soft)]/70' : 'bg-amber-500/10'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <FileText className={`h-3.5 w-3.5 shrink-0 ${isScriptCard ? 'text-[var(--primary)]' : 'text-amber-500'}`} />
          <span className="truncate">{cardData.snapshot?.name || (isScriptCard ? '分镜脚本' : '提示词卡片')}</span>
        </div>
        {isScriptCard && (
          <span className="rounded bg-[var(--primary)] px-1.5 py-0.5 text-[9px] font-medium text-[var(--primary-foreground)]">
            脚本
          </span>
        )}
      </header>
      <div className="p-2.5">
        <textarea
          value={cardData.text ?? ''}
          onChange={(e) =>
            canvasStore.updateNodeData(id, (prev) => ({
              ...prev,
              text: e.target.value,
              snapshot: { ...prev.snapshot, prompt: e.target.value },
            }))
          }
          rows={4}
          placeholder="输入通用风格词、角色设定或口播脚本，拖线接入下游节点…"
          className="gravity-canvas-field nodrag nopan w-full resize-none p-2 text-[11px]"
        />
      </div>

      <NodeToolbar isVisible={isSingleSelected} position={Position.Bottom} offset={12} className="z-50">
        <div
          aria-label="提示词悬浮创作栏"
          className="gravity-libtv-composer gravity-canvas-panel nodrag nopan nowheel w-[420px] space-y-2 rounded-2xl p-2.5"
        >
          <div className="flex flex-wrap gap-1.5">
            {SCRIPT_PROMPT_STARTERS.map((st) => (
              <button
                key={st.label}
                type="button"
                onClick={() =>
                  canvasStore.updateNodeData(id, (prev) => ({
                    ...prev,
                    text: st.text,
                    snapshot: { ...prev.snapshot, prompt: st.text },
                  }))
                }
                className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2 py-1 text-[10px] font-medium text-[var(--gc-text-secondary)] hover:border-amber-500 hover:text-[var(--gc-text)]"
              >
                {st.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={breakingDown}
              onClick={() => void handleBreakdownToStoryboard()}
              className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-600 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {breakingDown ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
              AI 拆镜铺画布
            </button>
            <button
              type="button"
              onClick={() => spawnDownstream('ImageGenNode')}
              className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-[var(--primary)] py-1.5 text-xs font-medium text-[var(--primary-foreground)] hover:opacity-90"
            >
              <Sparkles className="h-3.5 w-3.5" />
              以此生图
            </button>
            <button
              type="button"
              onClick={() => spawnDownstream('VideoGenNode')}
              className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-rose-600 py-1.5 text-xs font-medium text-white hover:bg-rose-500"
            >
              <Film className="h-3.5 w-3.5" />
              以此生视频
            </button>
          </div>
        </div>
      </NodeToolbar>
    </div>
  );
}

export function AudioNode({ id, data, selected }: NodeProps) {
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const isSingleSelected = useIsSingleSelected(selected);
  const cardData = (data ?? {}) as CanvasNodeData;
  const params = cardData.params ?? {};
  const task = cardData.task;
  const isRunning = task?.status === 'running' || task?.status === 'queued';
  const isFailed = task?.status === 'failed';
  const audioUrl = cardData.snapshot?.media_url || null;
  const duration = cardData.snapshot?.duration ?? null;
  const voice = params.voice === 'male' ? 'male' : 'female';

  const handleRun = async () => {
    if (!canvasId || isRunning) return;
    await canvasStore.flushSave();
    void window.gravity.canvas.runNode(canvasId, id);
  };

  const handleUploadAudio = async () => {
    if (!canvasId || !window.gravity?.canvas?.pickLocalMedia) return;
    try {
      const items = await window.gravity.canvas.pickLocalMedia(canvasId);
      const audio = items.find((i) => i.mediaKind === 'audio');
      if (!audio) {
        if (items.length > 0) canvasStore.showToast('请选择音频文件（MP3 / WAV / M4A）', 'info');
        return;
      }
      canvasStore.updateNodeData(id, (prev) => ({
        ...prev,
        snapshot: {
          ...prev.snapshot,
          name: prev.snapshot?.name || audio.name,
          media_url: audio.filePath,
        },
      }));
      canvasStore.showToast(`已载入本地音频「${audio.name}」`, 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '导入音频失败', 'error');
    }
  };

  return (
    <div
      className={`gravity-canvas-card w-[276px] rounded-2xl border transition-all ${
        selected
          ? 'border-cyan-500 ring-2 ring-cyan-500/25'
          : isFailed
            ? 'border-red-500/60'
            : 'hover:border-cyan-500/50'
      } ${isRunning ? 'gravity-canvas-node-busy' : ''}`}
    >
      <Handle id="prompt" type="target" position={Position.Left} className={`!h-3 !w-3 !border-2 ${PORT_COLORS.text.border} ${PORT_COLORS.text.bg}`} />
      <Handle id="audio" type="source" position={Position.Right} className={`!h-3 !w-3 !border-2 ${PORT_COLORS.audio.border} ${PORT_COLORS.audio.bg}`} />
      <header className="flex items-center justify-between rounded-t-2xl border-b border-[var(--gc-border)] bg-cyan-500/10 px-3 py-2 text-[11px] font-semibold text-[var(--gc-text)]">
        <div className="flex min-w-0 items-center gap-1.5">
          <Volume2 className="h-3.5 w-3.5 shrink-0 text-cyan-600" />
          <span className="truncate">{cardData.snapshot?.name || '配音 / 音频卡'}</span>
        </div>
        {duration ? (
          <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-medium text-cyan-600">
            {duration}s
          </span>
        ) : null}
      </header>
      <div className="space-y-2 p-2.5">
        <p className="line-clamp-3 min-h-[40px] rounded-xl bg-[var(--gc-card-soft)] p-2 text-[11px] leading-relaxed text-[var(--gc-text-secondary)]">
          {(cardData.text ?? '').trim() || '点击选中后在下方悬浮栏输入对白旁白或上传本地音轨…'}
        </p>
        {isFailed && task?.error && (
          <div className="rounded-lg bg-red-500/10 px-2 py-1 text-[10px] text-red-500">{task.error}</div>
        )}
        {audioUrl && (
          <button
            type="button"
            onClick={() => void window.gravity.canvas.openMedia(audioUrl)}
            className="nodrag flex w-full items-center justify-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/10 py-1.5 text-[11px] font-medium text-cyan-600 hover:bg-cyan-500/20"
          >
            <ExternalLink className="h-3 w-3" />
            试听已合成配音
          </button>
        )}
      </div>

      <NodeToolbar isVisible={isSingleSelected} position={Position.Bottom} offset={12} className="z-50">
        <div
          aria-label="配音悬浮创作栏"
          className="gravity-libtv-composer gravity-canvas-panel nodrag nopan nowheel w-[412px] space-y-2 rounded-2xl p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void handleUploadAudio()}
              className="flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--gc-text)] hover:border-cyan-500"
            >
              <Upload className="h-3 w-3" />
              上传音频
            </button>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--gc-muted)]">音色</span>
              <select
                aria-label="配音音色"
                value={voice}
                onChange={(e) =>
                  canvasStore.updateNodeData(id, (prev) => ({
                    ...prev,
                    params: { ...prev.params, voice: e.target.value as 'male' | 'female' },
                  }))
                }
                className="gravity-canvas-field px-2 py-1 text-[11px]"
              >
                <option value="female">女声</option>
                <option value="male">男声</option>
              </select>
            </div>
          </div>

          <textarea
            value={cardData.text ?? ''}
            onChange={(e) =>
              canvasStore.updateNodeData(id, (prev) => ({ ...prev, text: e.target.value }))
            }
            rows={3}
            placeholder="输入对白或旁白（自动合成配音并在合并成片时同步为字幕）…"
            className="gravity-canvas-field w-full resize-none p-2 text-xs leading-relaxed"
          />

          <div className="flex justify-end">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => void handleRun()}
              className="flex items-center gap-1.5 rounded-xl bg-cyan-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-45"
            >
              {isRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5" />}
              {audioUrl ? '重新配音' : '生成配音'}
            </button>
          </div>
        </div>
      </NodeToolbar>
    </div>
  );
}

export function AssetCardNode({ id, data, selected, type }: NodeProps) {
  const isSingleSelected = useIsSingleSelected(selected);
  const cardData = (data ?? {}) as CanvasNodeData;
  const isVideo = type === 'VideoCard';
  const mediaPath = cardData.snapshot?.media_url || null;
  const imgSrc = toPreviewSrc(isVideo ? cardData.snapshot?.thumbnail_url : mediaPath);

  const deriveFromImage = (targetType: 'ImageGenNode' | 'VideoGenNode') => {
    const self = canvasStore.getState().nodes.find((n) => n.id === id);
    const baseX = (self?.position.x ?? 120) + 310;
    const baseY = self?.position.y ?? 120;
    const newNode: FlowCanvasNode =
      targetType === 'ImageGenNode'
        ? {
            id: createNodeId('imagegen'),
            type: 'ImageGenNode',
            position: { x: baseX, y: baseY },
            data: {
              snapshot: { name: `${cardData.snapshot?.name || '参考图'} · 图生图` },
              params: { prompt: '', model: 'image-01', aspect_ratio: '9:16' },
              versions: [],
            },
          }
        : {
            id: createNodeId('videogen'),
            type: 'VideoGenNode',
            position: { x: baseX, y: baseY },
            data: {
              snapshot: { name: `${cardData.snapshot?.name || '参考图'} · 图生视频` },
              params: { prompt: '', model: 'MiniMax-H3', duration_seconds: 6, aspect_ratio: '9:16' },
              versions: [],
            },
          };
    canvasStore.insertLinkedNode(
      id,
      newNode,
      targetType === 'ImageGenNode' ? 'ref_images' : 'first_frame',
      'image'
    );
  };

  return (
    <div
      className={`gravity-canvas-card w-[232px] overflow-hidden rounded-2xl border ${
        selected ? 'border-[var(--primary)] ring-2 ring-[var(--ring)]' : ''
      }`}
    >
      <Handle
        id={isVideo ? 'video' : 'image'}
        type="source"
        position={Position.Right}
        className={`!h-3 !w-3 !border-2 ${isVideo ? `${PORT_COLORS.video.border} ${PORT_COLORS.video.bg}` : `${PORT_COLORS.image.border} ${PORT_COLORS.image.bg}`}`}
      />
      <div className="relative h-36 w-full bg-[var(--gc-media-bg)]">
        {imgSrc ? (
          <img src={imgSrc} alt={cardData.snapshot?.name || '素材'} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-[var(--gc-muted)]">
            {isVideo ? <Film className="h-6 w-6" /> : <ImageIcon className="h-6 w-6" />}
          </div>
        )}
        {isVideo && mediaPath && (
          <button
            type="button"
            onClick={() => void window.gravity.canvas.openMedia(mediaPath)}
            className="nodrag absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-rose-600/90 text-white shadow-lg hover:bg-rose-500"
            title="播放本地视频"
          >
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          </button>
        )}
      </div>
      <div className="truncate px-3 py-2 text-[11px] font-medium text-[var(--gc-text)]">
        {cardData.snapshot?.name || (isVideo ? '本地视频' : '参考图片')}
      </div>

      <NodeToolbar isVisible={isSingleSelected} position={Position.Bottom} offset={10} className="z-50">
        <div className="gravity-canvas-panel nodrag nopan flex items-center gap-1.5 rounded-xl p-1.5 text-[11px]">
          {isVideo ? (
            <>
              {mediaPath && (
                <>
                  <button
                    type="button"
                    onClick={() => void window.gravity.canvas.openMedia(mediaPath)}
                    className="flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-500"
                  >
                    <Play className="h-3 w-3 fill-current" />
                    系统播放
                  </button>
                  <button
                    type="button"
                    onClick={() => canvasStore.openMediaTool('trim', id)}
                    className="flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2.5 py-1 font-medium text-[var(--gc-text)] hover:border-[var(--primary)]"
                  >
                    <Scissors className="h-3 w-3 text-[var(--primary)]" />
                    裁剪/工具
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => canvasStore.setReelModalOpen(true)}
                className="flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2.5 py-1 font-medium text-[var(--gc-text)] hover:border-emerald-500"
              >
                <Scissors className="h-3 w-3 text-emerald-600" />
                进入成片出口
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => deriveFromImage('ImageGenNode')}
                className="flex items-center gap-1 rounded-lg bg-[var(--primary)] px-2.5 py-1 font-medium text-[var(--primary-foreground)] hover:opacity-90"
              >
                <Sparkles className="h-3 w-3" />
                作为参考生图
              </button>
              <button
                type="button"
                onClick={() => deriveFromImage('VideoGenNode')}
                className="flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 font-medium text-white hover:bg-rose-500"
              >
                <Film className="h-3 w-3" />
                作为首帧生视频
              </button>
            </>
          )}
        </div>
      </NodeToolbar>
    </div>
  );
}

const TONE_STYLES: Record<CanvasAccentTone, { frame: string; dot: string; badge: string }> = {
  purple: {
    frame: 'border-purple-500/30 bg-purple-500/[0.045] text-purple-700 dark:border-purple-400/30 dark:bg-purple-500/[0.07] dark:text-purple-200',
    dot: 'bg-purple-500',
    badge: 'border-purple-500/25 bg-[var(--gc-card-bg)]/90',
  },
  sky: {
    frame: 'border-sky-500/30 bg-sky-500/[0.045] text-sky-700 dark:border-sky-400/30 dark:bg-sky-500/[0.07] dark:text-sky-200',
    dot: 'bg-sky-500',
    badge: 'border-sky-500/25 bg-[var(--gc-card-bg)]/90',
  },
  emerald: {
    frame: 'border-emerald-500/30 bg-emerald-500/[0.045] text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-500/[0.07] dark:text-emerald-200',
    dot: 'bg-emerald-500',
    badge: 'border-emerald-500/25 bg-[var(--gc-card-bg)]/90',
  },
  amber: {
    frame: 'border-amber-500/30 bg-amber-500/[0.045] text-amber-700 dark:border-amber-400/30 dark:bg-amber-500/[0.07] dark:text-amber-200',
    dot: 'bg-amber-500',
    badge: 'border-amber-500/25 bg-[var(--gc-card-bg)]/90',
  },
  rose: {
    frame: 'border-rose-500/30 bg-rose-500/[0.045] text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/[0.07] dark:text-rose-200',
    dot: 'bg-rose-500',
    badge: 'border-rose-500/25 bg-[var(--gc-card-bg)]/90',
  },
};

export function GroupFrameNode({ id, data, selected }: NodeProps) {
  const cardData = (data ?? {}) as CanvasNodeData;
  const tone = cardData.tone || 'purple';
  const style = TONE_STYLES[tone];
  return (
    <div
      className={`h-full w-full rounded-3xl border border-dashed backdrop-blur-[1px] transition-colors ${style.frame} ${
        selected ? 'ring-2 ring-[var(--ring)]' : ''
      }`}
    >
      <NodeResizer isVisible={Boolean(selected)} minWidth={280} minHeight={200} />
      <div className="flex items-center justify-between px-4 py-3">
        <div className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 shadow-2xs backdrop-blur-md ${style.badge}`}>
          <span className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`} />
          <input
            value={cardData.snapshot?.name || '分区'}
            onChange={(e) =>
              canvasStore.updateNodeData(id, (prev) => ({
                ...prev,
                snapshot: { ...prev.snapshot, name: e.target.value },
              }))
            }
            style={{ width: `${Math.max(8, Math.min(30, (cardData.snapshot?.name || '分区').length * 1.15 + 1.5))}em` }}
            className="gravity-canvas-inline-input nodrag text-xs font-semibold tracking-tight"
          />
        </div>
      </div>
    </div>
  );
}

export function StickyNoteNode({ id, data, selected }: NodeProps) {
  const cardData = (data ?? {}) as CanvasNodeData;
  return (
    <div
      className={`w-[228px] rounded-xl border bg-amber-500/12 p-3 shadow-md ${
        selected ? 'border-amber-500 ring-2 ring-amber-500/25' : 'border-amber-500/35'
      }`}
    >
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-amber-600">
        <StickyNoteIcon className="h-3.5 w-3.5" />
        <span>导演批注</span>
      </div>
      <textarea
        value={cardData.text ?? ''}
        onChange={(e) =>
          canvasStore.updateNodeData(id, (prev) => ({ ...prev, text: e.target.value }))
        }
        rows={4}
        placeholder="记录镜头修改意见或审片批注…"
        className="gravity-canvas-inline-input nodrag nopan w-full resize-none text-[11px] leading-relaxed text-[var(--gc-text)] placeholder:text-[var(--gc-muted)]"
      />
    </div>
  );
}

