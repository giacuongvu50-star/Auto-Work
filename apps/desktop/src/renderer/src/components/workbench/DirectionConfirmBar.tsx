import { ArrowRight, Check } from 'lucide-react';
import { STRATEGY_CONFIRMATION_REQUEST } from '@gravity/core';

/**
 * 方向已经聊清、但还没有正式确认时，给一个始终可见的一键确认入口。
 * 点击后由合伙人保存/生成正式方向并确认，再继续整理作品。
 */
export default function DirectionConfirmBar({ busy = false, onSend }: { busy?: boolean; onSend: (text: string) => void }) {
  return <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary-border bg-card px-3 py-2">
    <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <Check size={14} aria-hidden="true" />
      方向已经聊清楚，确认后继续整理作品。
    </span>
    <button
      type="button"
      disabled={busy}
      onClick={() => onSend(STRATEGY_CONFIRMATION_REQUEST)}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground transition hover:brightness-95 disabled:opacity-60"
    >
      确认这个方向，继续整理
      <ArrowRight size={14} aria-hidden="true" />
    </button>
  </div>;
}
