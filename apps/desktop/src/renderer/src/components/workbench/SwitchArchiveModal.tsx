/**
 * 切换档案遇到未确认策略草稿时的弹窗(PRD 决策 12 / 技术方案 §3.12:
 * 「切换遇未确认策略草稿弹框(保留 / 删除 / 取消)」)。
 *
 * 触发:ProfileSwitcher 检测到当前 strategy 存在但 confirmedAt 为空。
 * 三个选项:
 * - 保留草稿并切换:草稿留在原档案下,切回来还能继续确认
 * - 删除草稿并切换:只删这条未确认策略,不动诊断与档案
 * - 取消切换:留在当前档案
 *
 * 设计:
 * - 不用原生 confirm:需要三个按钮 + 草稿摘要,让用户知道处理的是哪份草稿
 * - Esc / 点遮罩等于「取消切换」(最保守:什么都不动)
 */

import { useEffect } from "react";

interface StrategyDraft {
  id: string;
  kind: string;
  confirmedAt: number | null;
  generatedAt: number;
  shortSummary: string;
}

export interface SwitchArchiveModalProps {
  draft: StrategyDraft;
  busy?: boolean;
  error?: string;
  targetProfileName: string;
  onKeepAndSwitch: () => void;
  onDiscardAndSwitch: () => void;
  onCancel: () => void;
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function SwitchArchiveModal({
  draft,
  busy = false,
  error,
  targetProfileName,
  onKeepAndSwitch,
  onDiscardAndSwitch,
  onCancel,
}: SwitchArchiveModalProps) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, busy]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="切换档案"
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-lg rounded-lg border border-border bg-background p-5 shadow-lg">
        <div className="mb-3">
          <h2 className="text-base font-semibold">切到「{targetProfileName}」前先确认一下</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            当前档案有一条 <strong>未确认</strong> 的策略草稿。保留的话,它留在原档案下,切回来还能继续确认;
            删除只删这条草稿,不动诊断和档案。
          </p>
        </div>

        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
          <div className="flex items-center gap-2">
            <span className="font-medium">{draft.kind === "personal" ? "B 线 定位方案" : "A 线 推广策略"}</span>
            <span className="text-amber-800/80">生成于 {formatDate(draft.generatedAt)}</span>
          </div>
          {draft.shortSummary && <p className="mt-1.5 line-clamp-3 text-amber-800/90">{draft.shortSummary}</p>}
        </div>

        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        {busy && <p role="status" className="mt-3 text-sm text-muted-foreground">正在切换档案…</p>}
        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            disabled={busy}
            className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            onClick={onKeepAndSwitch}
            autoFocus
          >
            保留草稿,切换过去
          </button>
          <button
            type="button"
            disabled={busy}
            className="w-full rounded-md bg-destructive px-4 py-2 text-sm font-medium text-white hover:bg-destructive/90"
            onClick={onDiscardAndSwitch}
          >
            删除草稿,切换过去
          </button>
          <button
            type="button"
            disabled={busy}
            className="w-full rounded-md border border-border bg-background px-4 py-2 text-sm font-medium hover:bg-muted/40"
            onClick={onCancel}
          >
            取消切换
          </button>
        </div>

        <p className="mt-3 text-[11px] text-muted-foreground">
          小贴士:也可以先在右侧摘要卡点「确认策略」,再切档案。
        </p>
      </div>
    </div>
  );
}
