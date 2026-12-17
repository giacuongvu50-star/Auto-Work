import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, Loader2, Sparkles, Type, X } from 'lucide-react';
import { getActiveNodeVersion, type CanvasNodeRecord } from '@gravity/core';
import { canvasStore, useCanvasSelector } from './canvasStore';
import { toPreviewSrc } from './nodes/nodeShared';
import {
  COVER_BADGE_PRESETS,
  COVER_TEMPLATES,
  renderCoverTypographyToCanvas,
  type CoverTemplateId,
  type CoverTextPosition,
} from './coverTypography';

export function CoverTypographyModal() {
  const nodeId = useCanvasSelector((s) => s.coverModalNodeId);
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const canvasName = useCanvasSelector((s) => s.name);
  const nodes = useCanvasSelector((s) => s.nodes);

  const targetNode = useMemo(
    () => (nodeId ? nodes.find((n) => n.id === nodeId) ?? null : null),
    [nodeId, nodes]
  );

  const imageSrc = useMemo(() => {
    if (!targetNode) return null;
    const activeVer = getActiveNodeVersion(targetNode as unknown as CanvasNodeRecord);
    return toPreviewSrc(activeVer?.url || targetNode.data?.snapshot?.media_url);
  }, [targetNode]);

  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [badge, setBadge] = useState('实测干货');
  const [template, setTemplate] = useState<CoverTemplateId>('xhs-bold');
  const [position, setPosition] = useState<CoverTextPosition>('bottom');
  const [fontScale, setFontScale] = useState(1);
  const [saving, setSaving] = useState<'apply' | 'saveAs' | null>(null);
  const [loadedImg, setLoadedImg] = useState<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!nodeId || !targetNode) return;
    const defaultTitle = canvasName.replace(/^.*?[｜|]\s*/, '').trim() || targetNode.data?.snapshot?.name || '高点击封面标题';
    setTitle(defaultTitle.slice(0, 26));
    setSubtitle('把复杂步骤收成 3 分钟可抄的实用模板');
    setBadge('实测干货');
    setTemplate('xhs-bold');
    setPosition('bottom');
    setFontScale(1);
  }, [nodeId, canvasName, targetNode]);

  useEffect(() => {
    if (!imageSrc) {
      setLoadedImg(null);
      return;
    }
    let alive = true;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (alive) setLoadedImg(img);
    };
    img.onerror = () => {
      if (alive) setLoadedImg(null);
    };
    img.src = imageSrc;
    return () => {
      alive = false;
    };
  }, [imageSrc]);

  useEffect(() => {
    if (!nodeId || !canvasRef.current) return;
    renderCoverTypographyToCanvas(canvasRef.current, loadedImg, {
      title,
      subtitle,
      badge,
      template,
      position,
      fontScale,
    });
  }, [nodeId, loadedImg, title, subtitle, badge, template, position, fontScale]);

  useEffect(() => {
    if (!nodeId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') canvasStore.closeCoverModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nodeId]);

  if (!nodeId || !targetNode) return null;

  const exportCover = async (mode: 'apply' | 'saveAs') => {
    if (!canvasId || !canvasRef.current || !window.gravity?.canvas?.saveRenderedImage) return;
    setSaving(mode);
    try {
      const dataUrl = canvasRef.current.toDataURL('image/png');
      const res = await window.gravity.canvas.saveRenderedImage(canvasId, {
        dataUrl,
        title: title || canvasName || '封面排版',
        saveAs: mode === 'saveAs',
      });
      if (res.canceled || !res.filePath) return;

      if (mode === 'saveAs') {
        canvasStore.showToast(`高清 3:4 封面已保存至 ${res.filePath}`, 'success');
      } else {
        const verId = `ver_cover_${Date.now()}`;
        canvasStore.updateNodeData(nodeId, (prev) => ({
          ...prev,
          active_version_id: verId,
          versions: [
            ...(prev.versions ?? []),
            {
              id: verId,
              url: res.filePath!,
              asset_id: res.assetId,
              thumbnail_url: res.filePath!,
              model: 'cover-typography',
              prompt: title || prev.params?.prompt || '',
              aspect_ratio: '3:4',
              created_at: new Date().toISOString(),
            },
          ],
          snapshot: {
            ...prev.snapshot,
            media_url: res.filePath!,
            thumbnail_url: res.filePath!,
          },
          task: { status: 'completed', progress: 100 },
        }));
        await canvasStore.flushSave();
        canvasStore.showToast('已烧录封面大字并设为当前节点最新版本，送审/导出将自动使用此封面', 'success');
        canvasStore.closeCoverModal();
      }
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '封面保存失败', 'error');
    } finally {
      setSaving(null);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="3:4 封面加字排版"
      className="fixed inset-0 z-[240] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={() => canvasStore.closeCoverModal()}
    >
      <div
        className="gravity-canvas-panel flex max-h-[92vh] w-full max-w-[940px] flex-col overflow-hidden rounded-2xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-[var(--gc-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-300">
              <Type className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[var(--gc-text)]">3:4 封面轻量加字排版（1:1 实时预览）</h2>
              <p className="text-[11px] text-[var(--gc-muted)]">
                专为小红书 / 抖音竖图封面设计，烧录后可直接替代节点新版本并同步进入审核与导出套图
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭封面排版"
            onClick={() => canvasStore.closeCoverModal()}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-[340px_1fr]">
          {/* Left: Live 1:1 3:4 Canvas Preview */}
          <div className="flex flex-col items-center gap-2.5">
            <div className="w-full max-w-[330px] overflow-hidden rounded-2xl border border-[var(--gc-border)] bg-black/90 shadow-lg">
              <canvas
                ref={canvasRef}
                className="block aspect-[3/4] w-full object-contain"
                aria-label="封面实时预览画布"
              />
            </div>
            <span className="text-[11px] text-[var(--gc-muted)]">
              输出规格：1080 × 1440 px（标准 3:4 高清 PNG）
            </span>
          </div>

          {/* Right: Controls */}
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="cover-title-input" className="text-xs font-medium text-[var(--gc-text)]">
                封面主标题（建议 8～18 字，自动智能折行）
              </label>
              <textarea
                id="cover-title-input"
                rows={2}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="输入一眼抓人的主标题，支持手动回车分行"
                className="w-full rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3 py-2 text-sm text-[var(--gc-text)] outline-none focus:border-[var(--primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cover-sub-input" className="text-xs font-medium text-[var(--gc-text)]">
                副标题 / 卖点补充（留空不显示）
              </label>
              <input
                id="cover-sub-input"
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder="例如：3 步搭建个人生活记忆库，再也不怕忘事"
                className="w-full rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3 py-2 text-xs text-[var(--gc-text)] outline-none focus:border-[var(--primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="cover-badge-input" className="text-xs font-medium text-[var(--gc-text)]">
                左上角标贴纸（留空不显示）
              </label>
              <input
                id="cover-badge-input"
                value={badge}
                onChange={(e) => setBadge(e.target.value)}
                placeholder="例如：实测干货"
                className="w-full rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3 py-1.5 text-xs text-[var(--gc-text)] outline-none focus:border-[var(--primary)]"
              />
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {COVER_BADGE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setBadge(preset)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                      badge === preset
                        ? 'border-[var(--primary)] bg-[var(--primary-soft)] font-medium text-[var(--accent-foreground)]'
                        : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-muted)] hover:text-[var(--gc-text)]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-[var(--gc-text)]">排版风格模板</div>
              <div className="grid grid-cols-2 gap-2">
                {COVER_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setTemplate(tpl.id)}
                    className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-all ${
                      template === tpl.id
                        ? 'border-[var(--primary)] bg-[var(--primary-soft)] ring-1 ring-[var(--ring)]'
                        : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] hover:border-[var(--primary)]/50'
                    }`}
                  >
                    <span className={`mt-0.5 h-6 w-6 shrink-0 rounded-lg bg-gradient-to-br ${tpl.swatch}`} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--gc-text)]">{tpl.name}</div>
                      <div className="text-[10.5px] text-[var(--gc-muted)]">{tpl.hint}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--gc-text)]">标题位置</div>
                <div className="flex rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-0.5">
                  {(
                    [
                      ['top', '顶部'],
                      ['center', '居中'],
                      ['bottom', '底部'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setPosition(val)}
                      className={`flex-1 rounded-lg py-1 text-xs font-medium transition-colors ${
                        position === val
                          ? 'bg-[var(--gc-card-bg)] text-[var(--gc-text)] shadow-xs'
                          : 'text-[var(--gc-muted)] hover:text-[var(--gc-text)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-medium text-[var(--gc-text)]">
                  <span>字号比例</span>
                  <span className="tabular-nums text-[var(--gc-muted)]">{Math.round(fontScale * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.8}
                  max={1.25}
                  step={0.05}
                  value={fontScale}
                  onChange={(e) => setFontScale(Number(e.target.value))}
                  aria-label="封文字号比例"
                  className="mt-1.5 w-full accent-[var(--primary)]"
                />
              </div>
            </div>
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--gc-border)] px-5 py-3">
          <span className="flex items-center gap-1.5 text-[11px] text-[var(--gc-muted)]">
            <Sparkles className="h-3.5 w-3.5 text-purple-500" />
            原图会作为历史版本 V1 保留，可随时切回无字原图对比
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving !== null}
              onClick={() => void exportCover('saveAs')}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3.5 text-xs font-medium text-[var(--gc-text)] hover:border-[var(--primary)] disabled:opacity-50"
            >
              {saving === 'saveAs' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              另存为高清 PNG
            </button>
            <button
              type="button"
              disabled={saving !== null}
              onClick={() => void exportCover('apply')}
              className="flex h-9 items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 text-xs font-semibold text-[var(--primary-foreground)] shadow-sm hover:opacity-95 disabled:opacity-50"
            >
              {saving === 'apply' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              应用为当前节点新版本
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
