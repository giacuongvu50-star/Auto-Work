import {getActiveNodeVersion,type CanvasNodeRecord} from '@gravity/core';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, CheckCircle2, Copy, Layers, Loader2, RefreshCw, Send, Sparkles, X } from 'lucide-react';
import { copyTextToClipboard, formatPublishCopy } from '@/lib/formatPublishCopy';
import { canvasStore, useCanvasSelector } from './canvasStore';

type CopyPackChannel = 'xiaohongshu' | 'douyin' | 'zhihu';
interface CanvasPlatformCopyVariant {
  channel: CopyPackChannel;
  label: string;
  title: string;
  body: string;
  hashtags: string[];
}

interface CanvasCopyPackModalProps {
  open: boolean;
  onClose: () => void;
  onNavigateReview?: () => void;
}

const CHANNEL_BADGE: Record<CopyPackChannel, string> = {
  xiaohongshu: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  douyin: 'bg-slate-800/10 text-slate-800 dark:bg-white/15 dark:text-slate-100',
  zhihu: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
};

export function CanvasCopyPackModal({ open, onClose, onNavigateReview }: CanvasCopyPackModalProps) {
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const saved=canvasStore.getState().nodes.map(n=>getActiveNodeVersion(n as unknown as CanvasNodeRecord)?.notePlan).find(Boolean);
  const [variants, setVariants] = useState<CanvasPlatformCopyVariant[]>(()=>saved?[{channel:'xiaohongshu',label:'小红书',title:saved.title,body:saved.body,hashtags:saved.hashtags}]:[]);
  const [activeChannel, setActiveChannel] = useState<CopyPackChannel>('xiaohongshu');
  const [selectedChannels, setSelectedChannels] = useState<Record<CopyPackChannel, boolean>>({
    xiaohongshu: true,
    douyin: true,
    zhihu: true,
  });
  const [loading, setLoading] = useState(false);
  const [usedLlm, setUsedLlm] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const [delivering, setDelivering] = useState<'single' | 'multi' | null>(null);

  const generate = async () => {
    if (!canvasId || !window.gravity?.canvas?.generateCopyPack) return;
    setLoading(true);
    try {
      await canvasStore.flushSave();
      const res = await window.gravity.canvas.generateCopyPack(canvasId);
      setVariants(res.variants);
      setUsedLlm(res.usedLlm);
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : 'AI 配文生成失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !canvasId) return;
    if (variants.length === 0) {
      void generate();
    }
  }, [open, canvasId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const active = variants.find((v) => v.channel === activeChannel) ?? variants[0] ?? null;

  const updateActive = (patch: Partial<CanvasPlatformCopyVariant>) => {
    if (!active) return;
    setVariants((prev) => prev.map((v) => (v.channel === active.channel ? { ...v, ...patch } : v)));
  };

  const handleCopy = async () => {
    if (!active) return;
    const ok = await copyTextToClipboard(
      formatPublishCopy({ title: active.title, body: active.body, hashtags: active.hashtags })
    );
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDeliverSingle = async () => {
    if (!canvasId || !active || delivering) return;
    setDelivering('single');
    try {
      await window.gravity.canvas.deliverToReview(canvasId, {
        channel: active.channel,
        title: active.title,
        body: active.body,
        hashtags: active.hashtags,
      });
      canvasStore.showToast(`已将「${active.label}」文案与套图送入审核中心`, 'success');
      onClose();
      onNavigateReview?.();
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '送审失败', 'error');
    } finally {
      setDelivering(null);
    }
  };

  const handleDeliverMulti = async () => {
    if (!canvasId || delivering || !window.gravity?.canvas?.deliverMultiReview) return;
    const picked = variants.filter((v) => selectedChannels[v.channel]);
    if (picked.length === 0) {
      canvasStore.showToast('请至少勾选 1 个发布平台', 'info');
      return;
    }
    setDelivering('multi');
    try {
      const res = await window.gravity.canvas.deliverMultiReview(
        canvasId,
        picked.map((v) => ({
          channel: v.channel,
          title: v.title,
          body: v.body,
          hashtags: v.hashtags,
        }))
      );
      canvasStore.showToast(`一鱼多吃完成：已同步送审 ${res.deliveredCount} 个平台专属版本`, 'success');
      onClose();
      onNavigateReview?.();
    } catch (err) {
      canvasStore.showToast(err instanceof Error ? err.message : '多平台送审失败', 'error');
    } finally {
      setDelivering(null);
    }
  };

  const checkedCount = variants.filter((v) => selectedChannels[v.channel]).length;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AI 一键配文与一鱼多吃跨平台改写"
      className="fixed inset-0 z-[240] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="gravity-canvas-panel flex max-h-[90vh] w-full max-w-[820px] flex-col overflow-hidden rounded-2xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-[var(--gc-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-300">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[var(--gc-text)]">AI 一键配文 · 一鱼多吃跨平台改写</h2>
              <p className="text-[11px] text-[var(--gc-muted)]">
                基于当前画布套图自动生成小红书 / 抖音 / 知乎三套平台原生文案，支持单平台或三平台一键同步送审
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => void generate()}
              className="flex h-8 items-center gap-1 rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2.5 text-xs font-medium text-[var(--gc-text)] hover:border-[var(--primary)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              重新生成
            </button>
            <button
              type="button"
              aria-label="关闭配文窗口"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-[var(--gc-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-[var(--gc-muted)]">
              <Loader2 className="h-6 w-6 animate-spin text-[var(--primary)]" />
              <span>正在结合画布配图生成小红书 / 抖音 / 知乎三平台原生文案…</span>
            </div>
          ) : active ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2" role="tablist" aria-label="切换平台文案">
                  {variants.map((v) => (
                    <div
                      key={v.channel}
                      className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition-colors ${
                        v.channel === active.channel
                          ? 'border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--accent-foreground)]'
                          : 'border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-muted)] hover:text-[var(--gc-text)]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedChannels[v.channel]}
                        onChange={(e) =>
                          setSelectedChannels((prev) => ({ ...prev, [v.channel]: e.target.checked }))
                        }
                        aria-label={`同步送审${v.label}`}
                        className="accent-[var(--primary)]"
                      />
                      <button
                        type="button"
                        role="tab"
                        aria-selected={v.channel === active.channel}
                        onClick={() => setActiveChannel(v.channel)}
                      >
                        {v.label}
                      </button>
                    </div>
                  ))}
                </div>
                {usedLlm !== null && (
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${CHANNEL_BADGE[active.channel]}`}>
                    {usedLlm ? 'AI 模型原生改写' : '结构化模板草稿（可直接编辑）'}
                  </span>
                )}
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="copypack-title" className="text-xs font-medium text-[var(--gc-text)]">
                    {active.label} · 标题
                  </label>
                  <input
                    id="copypack-title"
                    value={active.title}
                    onChange={(e) => updateActive({ title: e.target.value })}
                    className="w-full rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3 py-2 text-sm font-medium text-[var(--gc-text)] outline-none focus:border-[var(--primary)]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="copypack-body" className="text-xs font-medium text-[var(--gc-text)]">
                    正文内容
                  </label>
                  <textarea
                    id="copypack-body"
                    rows={8}
                    value={active.body}
                    onChange={(e) => updateActive({ body: e.target.value })}
                    className="w-full rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3 py-2.5 text-sm leading-relaxed text-[var(--gc-text)] outline-none focus:border-[var(--primary)]"
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="copypack-tags" className="text-xs font-medium text-[var(--gc-text)]">
                    话题标签（用空格或逗号分隔）
                  </label>
                  <input
                    id="copypack-tags"
                    value={active.hashtags.join(' ')}
                    onChange={(e) =>
                      updateActive({
                        hashtags: e.target.value
                          .split(/[\s,，#]+/)
                          .map((t) => t.trim())
                          .filter(Boolean)
                          .slice(0, 8),
                      })
                    }
                    className="w-full rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3 py-2 text-xs text-[var(--gc-text)] outline-none focus:border-[var(--primary)]"
                  />
                </div>
              </div>
            </>
          ) : null}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--gc-border)] px-5 py-3">
          <button
            type="button"
            disabled={!active}
            onClick={() => void handleCopy()}
            className="flex h-9 items-center gap-1.5 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3 text-xs font-medium text-[var(--gc-text)] hover:border-[var(--primary)] disabled:opacity-50"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? '已复制当前平台文案' : '复制当前文案'}
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!active || delivering !== null}
              onClick={() => void handleDeliverSingle()}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-[var(--primary-border)] bg-[var(--primary-soft)] px-3.5 text-xs font-medium text-[var(--accent-foreground)] hover:border-[var(--primary)] disabled:opacity-50"
            >
              {delivering === 'single' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              仅送审当前平台
            </button>
            <button
              type="button"
              disabled={!active || delivering !== null || checkedCount === 0}
              onClick={() => void handleDeliverMulti()}
              className="flex h-9 items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 text-xs font-semibold text-[var(--primary-foreground)] shadow-sm hover:opacity-95 disabled:opacity-50"
            >
              {delivering === 'multi' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : checkedCount > 1 ? (
                <Layers className="h-3.5 w-3.5" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              一鱼多吃 · 同步送审 {checkedCount} 平台
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
