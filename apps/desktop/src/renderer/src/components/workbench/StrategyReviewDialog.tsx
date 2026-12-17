import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Strategy } from '@gravity/core';
import { useChat } from '@/components/chat/ChatProvider';
import DirectionEditor from '@/pages/DirectionEditor';
import '@/pages/positioning-planning.css';
import './strategy-review.css';

const GrowthStrategy = lazy(() => import('@/pages/GrowthStrategy'));

/**
 * 工作台内核对方向，不再要求先跳到「定位与规划」。
 * 编辑与确认复用定位与规划的 DirectionEditor；完整方向按需展开。
 */
export default function StrategyReviewDialog({ open, strategy, disabled, onClose, onConfirmed, onDiscuss, onSend }: {
  open: boolean;
  strategy: Strategy | null;
  disabled: boolean;
  onClose: () => void;
  onConfirmed: () => void;
  onDiscuss: () => void;
  onSend: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const chat = useChat();
  const [details, setDetails] = useState(false);
  const initiallyConfirmed = useRef(false);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && strategy && !element.open) element.showModal();
    else if ((!open || !strategy) && element.open) element.close();
  }, [open, strategy]);
  useEffect(() => { if (!open) setDetails(false); }, [open]);
  useEffect(() => { if (open) initiallyConfirmed.current = !!strategy?.confirmedAt; }, [open, strategy?.id]);
  if (!strategy || !open) return null;
  return <dialog
    ref={dialog}
    className="gravity-strategy-review"
    aria-labelledby="gravity-strategy-review-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClose={() => { if (open) onClose(); }}
  >
    <header>
      <div><h2 id="gravity-strategy-review-title">核对方向</h2><p>先看完整方向；确认后，直接在工作台安排内容。</p></div>
      <button type="button" aria-label="关闭方向核对" onClick={onClose}><X size={18} /></button>
    </header>
    <div className="gravity-strategy-review-body">
      <DirectionEditor
        key={strategy.id}
        strategy={strategy}
        disabled={disabled}
        details={details}
        onDetails={() => setDetails(value => !value)}
        onDiscuss={onDiscuss}
        onContinue={() => {
          if (initiallyConfirmed.current) onClose();
          else { initiallyConfirmed.current = true; onConfirmed(); }
        }}
      />
      {details && <section className="gravity-strategy-review-detail" aria-label="完整定位方向">
        <Suspense fallback={<p className="p-4 text-xs text-muted-foreground">正在加载完整方向…</p>}>
          <GrowthStrategy
            embedded
            sessionId={chat.currentSessionId}
            onNavigate={onClose}
            chatBusy={chat.busy || disabled}
            onStart={message => { onClose(); onSend(message); }}
          />
        </Suspense>
      </section>}
    </div>
  </dialog>;
}
