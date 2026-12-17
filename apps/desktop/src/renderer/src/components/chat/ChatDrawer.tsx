import { useCallback, useEffect, useRef, useState } from "react";
import { Crosshair, X } from "lucide-react";
import { viewPageLabel } from "@gravity/core";
import { cn } from "@/lib/utils";
import ChatPanel from "@/components/chat/ChatPanel";
import { useChat } from "@/components/chat/ChatProvider";
import { useViewContext } from "@/components/chat/ViewContextProvider";
import { useWorkbenchState } from "@/components/workbench/useWorkbenchState";

/**
 * 就地对话的右侧抽屉(docs/43 §2.1)。
 *
 * 它**不是第二个对话**:内容、会话、busy、错误横幅全部来自 `ChatProvider`,
 * 与「工作台 · 对话」那一页是同一份(P1 就是为这件事做的)。抽屉的职责只有三件:
 * 把面板放到侧边、把「当前在看什么」显示出来、让宽度可调。
 *
 * 关掉只是收起来,**不结束会话** —— 下次打开还在原地。
 */
const WIDTH_KEY = "gravity.chatDrawer.width";
const MIN_WIDTH = 320;
const MAX_WIDTH = 720;
const DEFAULT_WIDTH = 420;

function storedWidth(): number {
  if (typeof window === "undefined") return DEFAULT_WIDTH;
  const raw = Number(window.localStorage?.getItem(WIDTH_KEY));
  // 坏值(手改过 / 换了屏幕)一律退回默认:一个 8px 宽的抽屉用户拉不回来
  return Number.isFinite(raw) && raw >= MIN_WIDTH && raw <= MAX_WIDTH ? raw : DEFAULT_WIDTH;
}

export default function ChatDrawer({ open, onClose, onOpenSettings }: { open: boolean; onClose: () => void; onOpenSettings: () => void }) {
  const chat = useChat();
  const { context } = useViewContext();
  const { state: wb } = useWorkbenchState();
  const [width, setWidth] = useState(storedWidth);
  const draggingRef = useRef(false);

  /** 拖边框改宽度。鼠标可能拖出窗口,所以监听挂在 window 上,松手才收 */
  const onDragStart = useCallback(() => { draggingRef.current = true; }, []);
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, window.innerWidth - e.clientX));
      setWidth(next);
    };
    const onUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      // 松手才写 localStorage:拖动过程中写会在一次拖拽里落几十次
      try { window.localStorage?.setItem(WIDTH_KEY, String(width)); } catch { /* 无痕模式等写不了,不影响用 */ }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [width]);

  if (!open) return null;

  return (
    <aside
      className="relative flex h-full shrink-0 flex-col border-l border-border bg-background"
      style={{ width }}
      aria-label="合伙人"
      data-testid="chat-drawer"
    >
      {/* 拖拽把手:4px 的热区,hover 才显色 —— 平时不该抢视觉 */}
      <div
        onMouseDown={onDragStart}
        role="separator"
        aria-orientation="vertical"
        aria-label="调整合伙人宽度"
        className="absolute left-0 top-0 h-full w-1 cursor-col-resize hover:bg-primary/40"
      />
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-sm font-semibold">合伙人</span>
        {/* 当前在看什么:有选中对象就报对象,否则报页面。
            这是**发出去的那句话会带上的东西**,所以必须看得见 —— 看不见就等于蒙着眼说「这个」 */}
        <span
          className={cn(
            "inline-flex min-w-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px]",
            context.selection ? "border-primary/30 bg-primary-soft text-[#4c1d95]" : "border-border text-muted-foreground",
          )}
          title={context.selection ? `当前选中:${context.selection.label}` : "这一页没有选中具体对象"}
          data-testid="chat-drawer-context"
        >
          <Crosshair className="size-3 shrink-0" />
          <span className="truncate">{context.selection ? context.selection.label : viewPageLabel(context.page)}</span>
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="收起合伙人"
          title="收起(⌘/Ctrl+J)"
          className="ml-auto rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1">
        <ChatPanel
          items={chat.items}
          streaming={chat.streaming}
          busy={chat.busy}
          mockMode={wb?.providerName === "mock"}
          profileId={wb?.profile?.id ?? null}
          profileKind={wb?.profile?.kind ?? null}
          usedTokens={chat.usedTokens}
          error={chat.error}
          onRetry={chat.retry}
          onRegenerate={chat.regenerate}
          sessions={chat.sessions}
            sessionsLoading={chat.sessionsLoading}
            sessionsError={chat.sessionsError}
            onReloadSessions={chat.loadSessions}
          currentSessionId={chat.currentSessionId}
          onSwitchSession={chat.switchSession}
          onDeleteSession={chat.deleteSession}
          onNewSession={() => void chat.newSession()}
          onSend={chat.send}
          onCancel={chat.cancel}
          onOpenSettings={onOpenSettings}
        />
      </div>
    </aside>
  );
}
