import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clapperboard,
  Download,
  Play,
  ExternalLink,
  Film,
  Loader2,
  Mic,
  Music,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  collectOrderedVideoClips,
  getNodeAudioUrl,
  getNodeVideoUrl,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
  type CanvasReelTransition,
  type CanvasSubtitleStyle,
  type OrderedVideoClip,
} from '@gravity/core';
import { fileUrl } from '@/lib/fileUrl';
import { buildReelSrtContent } from './canvasWorkflowIO';
import { canvasStore, useCanvasSelector } from './canvasStore';

interface EditableReelClip extends OrderedVideoClip {
  trimStart: number;
  trimEnd: number;
  subtitleText: string;
}

const TRANSITION_OPTIONS: Array<{ value: CanvasReelTransition; label: string }> = [
  { value: 'none', label: '硬切（无转场）' },
  { value: 'dissolve', label: '平滑叠化' },
  { value: 'fade', label: '黑场淡入淡出' },
  { value: 'wipeleft', label: '左滑擦除' },
];

const SUBTITLE_STYLE_OPTIONS: Array<{ value: CanvasSubtitleStyle; label: string }> = [
  { value: 'card', label: '黑底白字' },
  { value: 'outline', label: '描边电影风' },
  { value: 'highlight', label: '金字种草风' },
];

const BGM_VOLUME_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0.18, label: '轻柔 18%' },
  { value: 0.26, label: '标准 26%' },
  { value: 0.4, label: '浓郁 40%' },
];

export function ReelExportModal({ onNavigateReview }: { onNavigateReview?: () => void }) {
  const open = useCanvasSelector((s) => s.reelModalOpen);
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const canvasName = useCanvasSelector((s) => s.name);
  const nodes = useCanvasSelector((s) => s.nodes);
  const edges = useCanvasSelector((s) => s.edges);

  const initialClips = useMemo(
    () =>
      open
        ? collectOrderedVideoClips(
            nodes as unknown as CanvasNodeRecord[],
            undefined,
            edges as unknown as CanvasEdgeRecord[]
          )
        : [],
    [open, nodes, edges]
  );

  const canvasAudioNodes = useMemo(
    () =>
      open
        ? nodes
            .filter((n) => n.type === 'AudioCard')
            .map((n) => ({
              id: n.id,
              name: n.data?.snapshot?.name || '画布音频',
              url: getNodeAudioUrl(n as unknown as CanvasNodeRecord),
            }))
            .filter((a): a is { id: string; name: string; url: string } => Boolean(a.url))
        : [],
    [open, nodes]
  );

  const existingFinalPath = useMemo(() => {
    const finalNode = nodes.find((n) => n.type === 'FinalCutNode');
    return finalNode ? getNodeVideoUrl(finalNode as CanvasNodeRecord) : null;
  }, [nodes]);

  const [clips, setClips] = useState<EditableReelClip[]>([]);
  const [filmstrips, setFilmstrips] = useState<Record<string, Array<{ time: number; path: string }>>>({});
  const [transition, setTransition] = useState<CanvasReelTransition>('dissolve');
  const [transitionDuration, setTransitionDuration] = useState<number>(0.45);
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(true);
  const [subtitleStyle, setSubtitleStyle] = useState<CanvasSubtitleStyle>('card');
  const [ttsVoice, setTtsVoice] = useState<'female' | 'male'>('female');
  const [ttsBusyId, setTtsBusyId] = useState<string | null>(null);
  const [batchTtsBusy, setBatchTtsBusy] = useState(false);
  const [ttsDurations, setTtsDurations] = useState<Record<string, number>>({});
  const [deliveryChannel, setDeliveryChannel] = useState<'xiaohongshu' | 'douyin' | 'bilibili'>('xiaohongshu');
  const [bgm, setBgm] = useState<{ path: string; name: string } | null>(null);
  const [bgmVolume, setBgmVolume] = useState<number>(0.26);
  const [bgmDucking, setBgmDucking] = useState<boolean>(true);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ percent: number; stage: string } | null>(null);
  const [cancelingExport, setCancelingExport] = useState(false);
  const player = useRef<HTMLDialogElement>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [mergedPath, setMergedPath] = useState<string | null>(null);
  const [mergedDuration, setMergedDuration] = useState<number | null>(null);

  useEffect(() => {
    if (!open || !canvasId || !exporting) return;
    const unsub = window.gravity?.canvas?.onEvent?.((evt) => {
      if (evt.canvasId !== canvasId) return;
      if (evt.type === 'reel-progress') {
        setExportProgress({ percent: evt.percent, stage: evt.stage });
      }
    });
    return () => {
      unsub?.();
    };
  }, [open, canvasId, exporting]);

  useEffect(() => {
    if (!open) return;
    const mapped: EditableReelClip[] = initialClips.map((c) => {
      const dur = Math.max(0.5, c.duration || 5);
      const tStart = Math.max(0, Math.min(dur - 0.4, c.trimStart ?? 0));
      const tEnd = Math.max(tStart + 0.4, Math.min(dur, c.trimEnd ?? dur));
      return {
        ...c,
        duration: dur,
        trimStart: Math.round(tStart * 10) / 10,
        trimEnd: Math.round(tEnd * 10) / 10,
        subtitleText: c.subtitle ?? '',
      };
    });
    setClips(mapped);
    setMergedPath(existingFinalPath);
    setMergedDuration(null);

    if (!canvasId) return;
    let cancelled = false;
    void (async () => {
      for (const clip of mapped) {
        if (cancelled) break;
        try {
          const strip = await window.gravity.canvas.clipFilmstrip(canvasId, clip.videoUrl, 5);
          if (!cancelled && strip.frames.length > 0) {
            setFilmstrips((prev) => ({ ...prev, [clip.nodeId]: strip.frames }));
            setClips((prev) =>
              prev.map((item) =>
                item.nodeId === clip.nodeId && strip.duration > 0
                  ? {
                      ...item,
                      duration: strip.duration,
                      trimEnd: Math.min(item.trimEnd > strip.duration ? strip.duration : item.trimEnd, strip.duration),
                    }
                  : item
              )
            );
          }
        } catch {
          // 单镜抽帧失败不影响主流程
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, initialClips, existingFinalPath, canvasId]);

  if (!open) return null;

  const rawSum = clips.reduce((acc, c) => acc + Math.max(0.4, c.trimEnd - c.trimStart), 0);
  const txOverlap = transition !== 'none' && clips.length >= 2 ? (clips.length - 1) * transitionDuration : 0;
  const estTotalDur = Math.max(0.5, Math.round((rawSum - txOverlap) * 10) / 10);

  const moveClip = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= clips.length) return;
    const next = [...clips];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    setClips(next);
  };

  const patchClip = (nodeId: string, patch: Partial<EditableReelClip>) => {
    setClips((prev) => prev.map((c) => (c.nodeId === nodeId ? { ...c, ...patch } : c)));
  };

  const handleSynthesizeSingleTts = async (clip: EditableReelClip) => {
    if (!canvasId || !clip.subtitleText.trim() || ttsBusyId || batchTtsBusy) return;
    setTtsBusyId(clip.nodeId);
    try {
      const res = await window.gravity.canvas.synthesizeClipTts(canvasId, {
        nodeId: clip.nodeId,
        text: clip.subtitleText.trim(),
        voice: ttsVoice,
      });
      patchClip(clip.nodeId, { audioUrl: res.filePath });
      setTtsDurations((prev) => ({ ...prev, [clip.nodeId]: res.duration }));
      canvasStore.updateNodeData(clip.nodeId, (prev) => ({
        ...prev,
        params: {
          ...prev.params,
          subtitle: clip.subtitleText.trim(),
          audio_url: res.filePath,
          voice: res.voice,
        },
      }));
      canvasStore.showToast(`「${clip.name}」口播配音已生成（${res.duration}s）`, 'success');
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '配音合成失败', 'error');
    } finally {
      setTtsBusyId(null);
    }
  };

  const handleBatchSynthesizeTts = async () => {
    if (!canvasId || batchTtsBusy || ttsBusyId) return;
    const targets = clips.filter((c) => c.subtitleText.trim().length > 0);
    if (targets.length === 0) {
      canvasStore.showToast('请先为至少一个镜头填写字幕或口播文案', 'info');
      return;
    }
    setBatchTtsBusy(true);
    let okCount = 0;
    try {
      for (const clip of targets) {
        setTtsBusyId(clip.nodeId);
        try {
          const res = await window.gravity.canvas.synthesizeClipTts(canvasId, {
            nodeId: clip.nodeId,
            text: clip.subtitleText.trim(),
            voice: ttsVoice,
          });
          patchClip(clip.nodeId, { audioUrl: res.filePath });
      setTtsDurations((prev) => ({ ...prev, [clip.nodeId]: res.duration }));
          canvasStore.updateNodeData(clip.nodeId, (prev) => ({
            ...prev,
            params: {
              ...prev.params,
              subtitle: clip.subtitleText.trim(),
              audio_url: res.filePath,
              voice: res.voice,
            },
          }));
          okCount += 1;
        } catch (err) {
          canvasStore.showToast(err instanceof Error ? err.message : `「${clip.name}」配音失败`, 'error');
          break;
        }
      }
      if (okCount > 0) {
        canvasStore.showToast(`已完成 ${okCount}/${targets.length} 个镜头的口播配音`, 'success');
      }
    } finally {
      setTtsBusyId(null);
      setBatchTtsBusy(false);
    }
  };

  const handlePickLocalBgm = async () => {
    if (!canvasId) return;
    const picked = await window.gravity.canvas.pickAudioFile(canvasId);
    if (picked) {
      setBgm({ path: picked.filePath, name: picked.name });
    }
  };

  const handleCancelMerge = async () => {
    if (!canvasId || !exporting || cancelingExport) return;
    setCancelingExport(true);
    try {
      await window.gravity.canvas.cancelExportReel?.(canvasId);
      setExportProgress((prev) => ({ percent: prev?.percent ?? 0, stage: '正在取消并清理临时文件…' }));
    } catch {
      // 忽略取消指令异常
    }
  };

  const handleMerge = async () => {
    if (!canvasId || clips.length === 0 || exporting) return;
    setExporting(true);
    setCancelingExport(false);
    setExportProgress({ percent: 4, stage: '正在保存画布配置并准备 FFmpeg…' });
    try {
      // 把用户调整好的入出点与字幕写回节点参数，便于下次打开延续编辑
      for (const clip of clips) {
        canvasStore.updateNodeData(clip.nodeId, (prev) => ({
          ...prev,
          params: {
            ...prev.params,
            trim_start: clip.trimStart,
            trim_end: clip.trimEnd,
            subtitle: clip.subtitleText.trim() || undefined,
            audio_url: clip.audioUrl || undefined,
          },
        }));
      }
      await canvasStore.flushSave();
      const res = await window.gravity.canvas.exportReel(canvasId, {
        clips: clips.map((c) => ({
          path: c.videoUrl,
          trimStart: c.trimStart,
          trimEnd: c.trimEnd,
          subtitle: c.subtitleText.trim() || undefined,
          audioPath: c.audioUrl || null,
        })),
        audioPaths: bgm ? [bgm.path] : undefined,
        bgmVolume,
        bgmDucking,
        aspectRatio: 'auto',
        transition,
        transitionDuration,
        burnSubtitles,
        subtitleStyle,
      });
      setMergedPath(res.filePath);
      setMergedDuration(res.durationSeconds);
      const refreshed = await window.gravity.canvas.get(canvasId);
      canvasStore.hydrate(refreshed);
      canvasStore.showToast(`已合成完整成片（${res.clipCount} 镜 · ${res.durationSeconds}s）`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '合并成片失败';
      if (msg.includes('已取消')) {
        canvasStore.showToast('已取消本次成片合成', 'info');
      } else {
        canvasStore.showToast(msg, 'error');
      }
    } finally {
      setExporting(false);
      setCancelingExport(false);
      setExportProgress(null);
    }
  };

  const handleAutoFillSubtitles = () => {
    if (clips.length === 0) return;
    let filled = 0;
    const nextClips = clips.map((clip, idx) => {
      if (clip.subtitleText.trim()) return clip;
      const effectiveDur = Math.max(1, clip.trimEnd - clip.trimStart);
      const isShort = effectiveDur <= 3.6;
      const line = isShort
        ? idx === 0
          ? '开场第一眼，氛围感直接拉满'
          : idx === clips.length - 1
            ? '质感直接拉满，建议先收藏'
            : '近看细节，体验与质感双在线'
        : idx === 0
          ? '开场第一眼就让人心动，氛围感直接拉满。'
          : idx === clips.length - 1
            ? '这样用起来省心又有质感，喜欢建议先收藏。'
            : '近看细节和真实体验都在线，一眼看清核心亮点。';
      filled += 1;
      return { ...clip, subtitleText: line };
    });
    if (filled === 0) {
      canvasStore.showToast('所有镜头都已填写口播词，可直接点「一键配音全部字幕」', 'info');
      return;
    }
    setClips(nextClips);
    canvasStore.showToast(`已按镜头时长自动填充 ${filled} 句口播词，可继续微调后一键配音`, 'success');
  };

  const hasSubtitles = clips.some((c) => c.subtitleText.trim().length > 0);
  const subtitlePreviewClip = useMemo(
    () => clips.find((c) => c.subtitleText.trim().length > 0) ?? clips[0] ?? null,
    [clips]
  );
  const subtitlePreviewText =
    subtitlePreviewClip?.subtitleText.trim() || '开场第一眼，氛围感直接拉满';
  const subtitlePreviewBg = subtitlePreviewClip
    ? filmstrips[subtitlePreviewClip.nodeId]?.[0]?.path || subtitlePreviewClip.posterUrl || null
    : null;

  const handleExportSrt = async () => {
    const srt = buildReelSrtContent(clips, transition, transitionDuration);
    if (!srt) {
      canvasStore.showToast('当前没有可导出的字幕，请先为至少一个镜头填写口播词', 'info');
      return;
    }
    try {
      const res = await window.gravity.canvas.saveTextFile(
        srt,
        `${canvasName || '成片字幕'}.srt`,
        'srt'
      );
      if (!res.canceled) {
        canvasStore.showToast('已导出 .srt 字幕文件（可直接导入剪映 / 抖音 / B 站）', 'success');
      }
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '导出字幕失败', 'error');
    }
  };

  const handleDeliverReview = async () => {
    if (!canvasId || !mergedPath) return;
    try {
      await window.gravity.canvas.deliverToReview(canvasId, {
        title: canvasName,
        channel: deliveryChannel,
      });
      canvasStore.showToast('已送入 Gravity 内容审核中心', 'success');
      canvasStore.setReelModalOpen(false);
      onNavigateReview?.();
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '送审失败', 'error');
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-[var(--gc-backdrop)] p-5 backdrop-blur-sm"
      onClick={() => canvasStore.setReelModalOpen(false)}
    >
      <div
        className="gravity-canvas-panel flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--gc-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Clapperboard className="h-4 w-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-[var(--gc-text)]">成片轻剪辑与发布出口</h3>
            <span className="rounded-full bg-[var(--gc-card-soft)] px-2 py-0.5 text-[11px] text-[var(--gc-muted)]">
              {clips.length} 镜 · 约 {mergedDuration ?? estTotalDur}s
            </span>
          </div>
          <div className="flex items-center gap-2">
            {clips.length > 0 && (
              <>
                {exporting && (
                  <button
                    type="button"
                    disabled={cancelingExport}
                    onClick={() => void handleCancelMerge()}
                    className="flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-500/15 disabled:opacity-50 dark:text-red-300"
                  >
                    {cancelingExport ? '取消中…' : '取消合成'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleMerge()}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {exporting
                    ? `合成中 ${exportProgress ? `${exportProgress.percent}%` : '…'}`
                    : '一键合成完整成片 (.mp4)'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => canvasStore.setReelModalOpen(false)}
              className="rounded-lg p-1.5 text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {exporting && exportProgress && (
          <div className="border-b border-emerald-500/25 bg-emerald-500/8 px-5 py-2.5 text-xs" role="status">
            <div className="flex items-center justify-between gap-2 text-[var(--gc-text)]">
              <span className="flex items-center gap-1.5 font-medium">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                {exportProgress.stage}
              </span>
              <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                {exportProgress.percent}%
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--gc-border)]">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${Math.max(4, exportProgress.percent)}%` }}
              />
            </div>
          </div>
        )}

        {/* 全局转场、配音音色、BGM 与字幕样式选项条 */}
        {clips.length > 0 && (
          <div className="space-y-2 border-b border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-[var(--gc-text-secondary)]">
                <span>镜头转场</span>
                <select
                  value={transition}
                  onChange={(e) => setTransition(e.target.value as CanvasReelTransition)}
                  className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-xs text-[var(--gc-text)]"
                >
                  {TRANSITION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              {transition !== 'none' && (
                <label className="flex items-center gap-1.5 text-[var(--gc-text-secondary)]">
                  <span>时长</span>
                  <select
                    value={transitionDuration}
                    onChange={(e) => setTransitionDuration(Number(e.target.value))}
                    className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-xs text-[var(--gc-text)]"
                  >
                    {[0.3, 0.45, 0.6, 0.8].map((d) => (
                      <option key={d} value={d}>
                        {d}s
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[var(--gc-text)]">
                <input
                  type="checkbox"
                  checked={burnSubtitles}
                  onChange={(e) => setBurnSubtitles(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--primary)]"
                />
                <span>烧录中文字幕</span>
              </label>

              {burnSubtitles && (
                <select
                  aria-label="字幕样式"
                  value={subtitleStyle}
                  onChange={(e) => setSubtitleStyle(e.target.value as CanvasSubtitleStyle)}
                  className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-xs text-[var(--gc-text)]"
                >
                  {SUBTITLE_STYLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                disabled={!hasSubtitles}
                onClick={() => void handleExportSrt()}
                title="按当前入出点与转场时间轴导出标准 .srt 字幕文件"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--gc-text)] hover:border-[var(--primary)] disabled:opacity-45"
              >
                <Download className="h-3 w-3" />
                导出 .srt 字幕
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 border-t border-[var(--gc-border)]/70 pt-2">
              <div className="flex items-center gap-1.5 text-[var(--gc-text-secondary)]">
                <Mic className="h-3.5 w-3.5 text-cyan-500" />
                <select
                  aria-label="口播音色"
                  value={ttsVoice}
                  onChange={(e) => setTtsVoice(e.target.value as 'female' | 'male')}
                  className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-xs text-[var(--gc-text)]"
                >
                  <option value="female">清亮女声</option>
                  <option value="male">沉稳男声</option>
                </select>
                <button
                  type="button"
                  disabled={batchTtsBusy || Boolean(ttsBusyId)}
                  onClick={handleAutoFillSubtitles}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-500/15 disabled:opacity-45 dark:text-indigo-200"
                >
                  <Sparkles className="h-3 w-3" />
                  一键填口播词
                </button>
                <button
                  type="button"
                  disabled={batchTtsBusy || Boolean(ttsBusyId)}
                  onClick={() => void handleBatchSynthesizeTts()}
                  className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-700 hover:bg-cyan-500/15 disabled:opacity-45 dark:text-cyan-200"
                >
                  {batchTtsBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Mic className="h-3 w-3" />}
                  一键配音全部字幕
                </button>
              </div>

              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <Music className="h-3.5 w-3.5 text-purple-500" />
                {bgm ? (
                  <>
                    <span className="max-w-[160px] truncate rounded-md bg-purple-500/12 px-2 py-0.5 text-[11px] font-medium text-purple-700 dark:text-purple-200">
                      BGM：{bgm.name}
                    </span>
                    <select
                      aria-label="BGM 音量"
                      value={bgmVolume}
                      onChange={(e) => setBgmVolume(Number(e.target.value))}
                      className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-1.5 py-0.5 text-[11px] text-[var(--gc-text)]"
                    >
                      {BGM_VOLUME_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <label
                      className="flex cursor-pointer items-center gap-1 rounded-md border border-purple-500/25 bg-purple-500/8 px-2 py-0.5 text-[11px] text-[var(--gc-text)]"
                      title="检测到人声口播或原声时自动压低 BGM，停顿后平滑回升"
                    >
                      <input
                        type="checkbox"
                        checked={bgmDucking}
                        onChange={(e) => setBgmDucking(e.target.checked)}
                        className="h-3 w-3 accent-purple-600"
                      />
                      <span>人声闪避</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setBgm(null)}
                      className="rounded p-0.5 text-[var(--gc-muted)] hover:bg-red-500/10 hover:text-red-500"
                      title="移除背景音乐"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <>
                    {canvasAudioNodes.length > 0 && (
                      <select
                        aria-label="从画布音频选择 BGM"
                        defaultValue=""
                        onChange={(e) => {
                          const found = canvasAudioNodes.find((a) => a.id === e.target.value);
                          if (found) setBgm({ path: found.url, name: found.name });
                        }}
                        className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-[11px] text-[var(--gc-text)]"
                      >
                        <option value="">选用画布音频作为 BGM…</option>
                        {canvasAudioNodes.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      onClick={() => void handlePickLocalBgm()}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--gc-text)] hover:border-[var(--primary)]"
                    >
                      选择本地 BGM
                    </button>
                  </>
                )}
              </div>
            </div>

            {burnSubtitles && (
              <div
                className="flex flex-wrap items-center gap-3 border-t border-[var(--gc-border)]/70 pt-2"
                data-testid="subtitle-style-preview"
              >
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-[var(--gc-text)]">字幕样式 1:1 实时预览</span>
                  <div className="flex items-center gap-1">
                    {SUBTITLE_STYLE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setSubtitleStyle(opt.value)}
                        className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                          subtitleStyle === opt.value
                            ? 'border-[var(--primary)] bg-[var(--primary-soft)] font-medium text-[var(--accent-foreground)]'
                            : 'border-[var(--gc-border)] bg-[var(--gc-card-bg)] text-[var(--gc-text-secondary)] hover:border-[var(--primary)]/50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="relative ml-auto flex h-16 min-w-[260px] flex-1 max-w-md items-end justify-center overflow-hidden rounded-lg border border-[var(--gc-border)] bg-gradient-to-br from-slate-900 via-slate-800 to-zinc-900 px-3 pb-2">
                  {subtitlePreviewBg && (
                    <img
                      src={fileUrl(subtitlePreviewBg)}
                      alt=""
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-80"
                    />
                  )}
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/15" />
                  <span
                    className="relative z-10 max-w-full truncate text-center text-[13px] leading-snug tracking-[0.02em]"
                    style={
                      subtitleStyle === 'outline'
                        ? {
                            background: 'transparent',
                            color: '#ffffff',
                            fontWeight: 700,
                            padding: '2px 8px',
                            WebkitTextStroke: '1px rgba(0, 0, 0, 0.88)',
                            textShadow: '0 2px 8px rgba(0, 0, 0, 0.85)',
                          }
                        : subtitleStyle === 'highlight'
                          ? {
                              background: 'rgba(15, 18, 30, 0.78)',
                              border: '1.5px solid rgba(250, 204, 21, 0.55)',
                              color: '#fde047',
                              fontWeight: 700,
                              borderRadius: '8px',
                              padding: '3px 11px',
                            }
                          : {
                              background: 'rgba(12, 14, 22, 0.72)',
                              color: '#ffffff',
                              fontWeight: 600,
                              borderRadius: '8px',
                              padding: '3px 11px',
                            }
                    }
                  >
                    {subtitlePreviewText}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {mergedPath && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-500/25 bg-emerald-500/10 px-5 py-2.5 text-xs text-[var(--gc-text)]">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>完整成片已落盘至素材库并同步至画布「最终成片节点」</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const dialog = player.current;
                  if (!dialog) return;
                  setPreviewFailed(false);
                  dialog.showModal();
                  const video = dialog.querySelector('video');
                  if (video) {
                    video.src = fileUrl(mergedPath);
                    void video.play().catch(() => { /* Controls allow manual playback. */ });
                  }
                }}
                className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
              >
                <Play className="h-3 w-3" />
                播放完整成片
              </button>
              <dialog ref={player} aria-label="完整成片预览"
                className="m-auto rounded-xl bg-slate-950 text-white backdrop:bg-black/70"
                onKeyDown={e => e.stopPropagation()}
                onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
                onClose={e => {
                  const video = e.currentTarget.querySelector('video');
                  video?.pause();
                  video?.removeAttribute('src');
                  video?.load();
                }}>
                <div className="flex items-center justify-between gap-5 px-4 py-3">
                  <span>完整成片预览</span>
                  <button type="button" className="ml-auto flex items-center gap-1"
                    onClick={() => void window.gravity.canvas.openMedia(mergedPath)}>
                    <ExternalLink className="h-3 w-3" />系统播放
                  </button>
                  <button type="button" aria-label="关闭成片预览" onClick={() => player.current?.close()}>
                    <X className="h-5 w-5" />
                  </button>
                </div>
                {previewFailed && <p role="alert" className="p-4">无法加载成片，请检查文件或尝试系统播放。</p>}
                <video key={mergedPath} aria-label="完整成片" controls playsInline
                  className="mx-auto max-h-[78vh] max-w-[88vw]" onError={() => setPreviewFailed(true)} />
              </dialog>
              <button
                type="button"
                onClick={() =>
                  void window.gravity.canvas.exportFile(mergedPath, `${canvasName || '最终成片'}.mp4`)
                }
                className="flex items-center gap-1 rounded-md border border-emerald-500/35 bg-[var(--gc-card-bg)] px-2.5 py-1 text-[11px] font-medium text-emerald-600 hover:bg-emerald-500/10"
              >
                <Download className="h-3 w-3" />
                另存 MP4
              </button>
              <select
                aria-label="目标发布渠道"
                value={deliveryChannel}
                onChange={(e) => setDeliveryChannel(e.target.value as 'xiaohongshu' | 'douyin' | 'bilibili')}
                className="rounded-md border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-[11px] font-medium text-[var(--gc-text)]"
              >
                <option value="xiaohongshu">发往小红书</option>
                <option value="douyin">发往抖音</option>
                <option value="bilibili">发往 B 站</option>
              </select>
              <button
                type="button"
                onClick={() => void handleDeliverReview()}
                className="flex items-center gap-1 rounded-md bg-[var(--primary)] px-2.5 py-1 text-[11px] font-medium text-[var(--primary-foreground)] hover:opacity-90"
              >
                <Send className="h-3 w-3" />
                送入审核中心
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {clips.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-sm text-[var(--gc-muted)]">
              <Film className="h-8 w-8 opacity-50" />
              <span>当前画布还没有已生成的视频片段</span>
            </div>
          ) : (
            <ul className="space-y-3">
              {clips.map((clip, idx) => {
                const frames = filmstrips[clip.nodeId] ?? [];
                const effectiveDur = Math.max(0.4, Math.round((clip.trimEnd - clip.trimStart) * 10) / 10);
                return (
                  <li
                    key={clip.nodeId}
                    className="space-y-2.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-3"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--gc-card-bg)] text-xs font-semibold text-[var(--gc-text-secondary)]">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-semibold text-[var(--gc-text)]">{clip.name}</span>
                          <span className="rounded bg-[var(--primary-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-foreground)]">
                            有效 {effectiveDur}s / 原长 {clip.duration}s
                          </span>
                          {clip.audioUrl && (
                            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-medium text-cyan-600">
                              已关联配音
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void window.gravity.canvas.openMedia(clip.videoUrl)}
                          className="rounded-md border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-[11px] font-medium text-[var(--gc-text)] hover:border-[var(--primary)]"
                        >
                          播放
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveClip(idx, -1)}
                          className="rounded p-1 text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)] disabled:opacity-30"
                          title="上移"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === clips.length - 1}
                          onClick={() => moveClip(idx, 1)}
                          className="rounded p-1 text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)] disabled:opacity-30"
                          title="下移"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* 5 帧缩略图胶片条，方便肉眼识别首尾废帧 */}
                    <div className="grid grid-cols-5 gap-1.5">
                      {frames.length > 0 ? (
                        frames.map((fr, fIdx) => {
                          const outOfTrim = fr.time < clip.trimStart || fr.time > clip.trimEnd;
                          return (
                            <div
                              key={fIdx}
                              className={`relative overflow-hidden rounded-lg border transition-opacity ${
                                outOfTrim
                                  ? 'border-[var(--gc-border)] opacity-35'
                                  : 'border-[var(--primary)]/50 opacity-100'
                              }`}
                            >
                              <img
                                src={fileUrl(fr.path)}
                                alt={`${clip.name} ${fr.time}s`}
                                className="h-14 w-full object-cover"
                              />
                              <span className="absolute bottom-0.5 right-1 rounded bg-black/65 px-1 text-[9px] text-white">
                                {fr.time.toFixed(1)}s
                              </span>
                            </div>
                          );
                        })
                      ) : clip.posterUrl ? (
                        <img
                          src={fileUrl(clip.posterUrl)}
                          alt={clip.name}
                          className="h-14 w-24 rounded-lg object-cover"
                        />
                      ) : (
                        <div className="flex h-14 items-center justify-center rounded-lg bg-[var(--gc-media-bg)] text-[10px] text-[var(--gc-muted)]">
                          抽帧中…
                        </div>
                      )}
                    </div>

                    {/* 入出点裁切滑块 + 单镜字幕输入框 */}
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="flex items-center gap-2 text-[11px] text-[var(--gc-text-secondary)]">
                        <span className="w-12 shrink-0">入点 {clip.trimStart.toFixed(1)}s</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, Number((clip.trimEnd - 0.4).toFixed(1)))}
                          step={0.1}
                          value={clip.trimStart}
                          onChange={(e) => patchClip(clip.nodeId, { trimStart: Number(e.target.value) })}
                          className="flex-1 accent-[var(--primary)]"
                        />
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-[var(--gc-text-secondary)]">
                        <span className="w-12 shrink-0">出点 {clip.trimEnd.toFixed(1)}s</span>
                        <input
                          type="range"
                          min={Math.min(clip.duration, Number((clip.trimStart + 0.4).toFixed(1)))}
                          max={clip.duration}
                          step={0.1}
                          value={clip.trimEnd}
                          onChange={(e) => patchClip(clip.nodeId, { trimEnd: Number(e.target.value) })}
                          className="flex-1 accent-[var(--primary)]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="shrink-0 text-[11px] text-[var(--gc-muted)]">本镜字幕</span>
                      <input
                        value={clip.subtitleText}
                        onChange={(e) => patchClip(clip.nodeId, { subtitleText: e.target.value })}
                        placeholder="留空不显示字幕；填写口播词后可点右侧一键生成配音…"
                        className="min-w-[180px] flex-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 py-1 text-xs text-[var(--gc-text)] outline-none focus:border-[var(--primary)]"
                      />
                      <button
                        type="button"
                        disabled={!clip.subtitleText.trim() || ttsBusyId !== null || batchTtsBusy}
                        onClick={() => void handleSynthesizeSingleTts(clip)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-700 hover:bg-cyan-500/15 disabled:opacity-45 dark:text-cyan-200"
                      >
                        {ttsBusyId === clip.nodeId ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Mic className="h-3 w-3" />
                        )}
                        {clip.audioUrl ? '重生成配音' : '生成配音'}
                      </button>
                      {clip.audioUrl && (
                        <audio
                          controls
                          preload="none"
                          src={fileUrl(clip.audioUrl)}
                          className="h-7 w-40 shrink-0"
                        />
                      )}
                    </div>
                    {(() => {
                      const cleanText = clip.subtitleText.trim();
                      if (!cleanText) return null;
                      const estSpeech = ttsDurations[clip.nodeId] ?? Math.round((cleanText.length / 4.2) * 10) / 10;
                      if (estSpeech <= effectiveDur + 0.3) return null;
                      return (
                        <p className="text-[11px] font-medium text-amber-600 dark:text-amber-300">
                          ⚠️ 口播预计 {estSpeech.toFixed(1)}s，略长于当前镜头 {effectiveDur.toFixed(1)}s，导出时后半句可能被截断，建议精简文案或拉长出点。
                        </p>
                      );
                    })()}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

export default ReelExportModal;
