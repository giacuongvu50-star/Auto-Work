import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  describeCanvasAgentAction,
  type CanvasAgentMessage,
  type CanvasEdgeRecord,
  type CanvasNodeRecord,
} from '@gravity/core';
import { canvasStore, useCanvasSelector } from './canvasStore';

export interface CanvasAgentChatPanelProps {
  onFocusNode: (nodeId: string) => void;
  onAppliedPlan: () => void;
}

export function CanvasAgentChatPanel({
  onFocusNode,
  onAppliedPlan,
}: CanvasAgentChatPanelProps) {
  const canvasId = useCanvasSelector((s) => s.canvasId);
  const nodes = useCanvasSelector((s) => s.nodes);
  const edges = useCanvasSelector((s) => s.edges);

  const [messages, setMessages] = useState<CanvasAgentMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);

  const selectedNodes = useMemo(() => nodes.filter((n) => n.selected), [nodes]);
  const selectedIds = useMemo(() => selectedNodes.map((n) => n.id), [selectedNodes]);
  const singleSelected = selectedNodes.length === 1 ? selectedNodes[0] : null;

  useEffect(() => {
    if (!canvasId || !window.gravity?.canvas?.agentHistory) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingHistory(true);
    window.gravity.canvas
      .agentHistory(canvasId)
      .then((list) => {
        if (!cancelled) setMessages(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canvasId]);

  useEffect(() => {
    const el = feedRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, sending]);

  const quickPrompts = useMemo(() => {
    if (singleSelected) {
      const label = singleSelected.data?.snapshot?.name || singleSelected.type;
      return [
        `优化当前选中「${label}」的提示词，增强画面质感与完播吸引力`,
        `基于当前选中节点，新增一个相连的下游视频节点`,
        '诊断当前画布还缺哪些环节才能合成发布',
        '帮我整理一下当前画布的节点布局',
      ];
    }
    return [
      '帮我拆一套 3 镜产品卖点短视频分镜流程',
      '新增一个带电影感风格提示词的生图节点',
      '新增一条 5 秒开场钩子口播配音卡',
      '诊断当前画布拓扑，给我下一步成片建议',
    ];
  }, [singleSelected]);

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || !canvasId || sending) return;
    if (!window.gravity?.canvas?.agentChat) {
      canvasStore.showToast('当前环境未注册画布 AI 对话接口', 'error');
      return;
    }

    setSending(true);
    if (!overrideText) setInput('');

    // 乐观展示用户消息，减少等待焦虑
    const optimisticId = `optimistic_${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: optimisticId, role: 'user', content: text, createdAt: Date.now() },
    ]);

    try {
      const res = await window.gravity.canvas.agentChat({
        canvasId,
        message: text,
        selectedNodeIds: selectedIds,
        nodes: nodes.map((n) => ({
          id: n.id,
          type: n.type || 'ImageCard',
          position: n.position,
          style: n.style as Record<string, unknown> | undefined,
          zIndex: n.zIndex,
          data: n.data ?? {},
        })) as CanvasNodeRecord[],
        edges: edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle,
          targetHandle: e.targetHandle,
          type: e.type,
          animated: e.animated,
          style: e.style as Record<string, unknown> | undefined,
          data: e.data,
        })) as CanvasEdgeRecord[],
      });
      setMessages(res.history);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      canvasStore.showToast(err instanceof Error ? err.message : 'AI 导演对话失败', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleApplyMessageActions = async (msg: CanvasAgentMessage) => {
    if (!canvasId || !msg.actions || msg.actions.length === 0) return;
    const res = canvasStore.applyAgentActions(msg.actions);
    await canvasStore.flushSave();

    if (res.addedNodeIds.length > 1 || res.shouldAutoLayout) {
      onAppliedPlan();
    } else if (res.addedNodeIds.length === 1) {
      onFocusNode(res.addedNodeIds[0]);
    } else if (res.updatedNodeIds.length === 1) {
      onFocusNode(res.updatedNodeIds[0]);
    }

    canvasStore.showToast(`已应用提案：${res.summary}（可 Cmd/Ctrl+Z 撤销）`, 'success');

    setMessages((prev) =>
      prev.map((m) =>
        m.id === msg.id ? { ...m, applied: true, appliedSummary: res.summary } : m
      )
    );

    if (window.gravity?.canvas?.agentMarkApplied) {
      try {
        const updated = await window.gravity.canvas.agentMarkApplied(canvasId, msg.id, res.summary);
        setMessages(updated);
      } catch {
        // 本地 UI 已更新，不阻断操作
      }
    }
  };

  const handleClear = async () => {
    if (!canvasId || messages.length === 0) return;
    setMessages([]);
    if (window.gravity?.canvas?.agentClear) {
      await window.gravity.canvas.agentClear(canvasId).catch(() => {});
    }
    canvasStore.showToast('已清空本画布的导演对话记录', 'info');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Context Indicator Bar */}
      <div className="mb-2 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-2.5 py-1.5 text-[10px]">
        <div className="flex min-w-0 items-center gap-1.5 text-[var(--gc-text-secondary)]">
          <Sparkles className="h-3 w-3 shrink-0 text-[var(--primary)]" />
          <span className="truncate">
            {singleSelected
              ? `上下文聚焦：${singleSelected.data?.snapshot?.name || singleSelected.type}`
              : selectedNodes.length > 1
                ? `已框选 ${selectedNodes.length} 个节点`
                : `全局画布上下文 · ${nodes.length} 节点`}
          </span>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => void handleClear()}
            title="清空对话"
            aria-label="清空对话"
            className="flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[var(--gc-muted)] hover:bg-[var(--gc-hover)] hover:text-red-500"
          >
            <Trash2 className="h-3 w-3" />
            清空
          </button>
        )}
      </div>

      {/* Chat Messages Feed */}
      <div ref={feedRef} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
        {loadingHistory ? (
          <div className="flex items-center justify-center gap-1.5 py-10 text-xs text-[var(--gc-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            读取本画布对话记录…
          </div>
        ) : messages.length === 0 ? (
          <div className="space-y-2.5 py-2">
            <div className="rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] p-3 text-xs leading-relaxed text-[var(--gc-text-secondary)]">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--gc-text)]">
                <Bot className="h-3.5 w-3.5 text-[var(--primary)]" />
                Gravity AI 导演已就绪
              </div>
              我会结合你的业务档案与当前画布拓扑，帮你拆镜、优化提示词、补齐节点或诊断发布链路。所有画布修改都会先出提案，由你确认后一键落盘。
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-medium text-[var(--gc-muted)]">快捷指令</div>
              {quickPrompts.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSend(q)}
                  className="block w-full rounded-xl border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2.5 py-2 text-left text-[11px] leading-snug text-[var(--gc-text)] transition-colors hover:border-[var(--primary)] hover:bg-[var(--primary-soft)]/40 disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            const actions = msg.actions ?? [];
            return (
              <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
                <div
                  className={`max-w-[92%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                    isUser
                      ? 'rounded-br-sm bg-[var(--primary)] text-[var(--primary-foreground)]'
                      : 'rounded-bl-sm border border-[var(--gc-border)] bg-[var(--gc-card-soft)] text-[var(--gc-text)]'
                  }`}
                >
                  {msg.content}
                </div>

                {!isUser && actions.length > 0 && (
                  <div className="mt-1.5 w-[94%] space-y-2 rounded-xl border border-[var(--primary-border)] bg-[var(--primary-soft)]/35 p-2.5">
                    <div className="flex items-center justify-between text-[10px] font-semibold text-[var(--gc-text)]">
                      <span className="flex items-center gap-1">
                        <Wand2 className="h-3 w-3 text-[var(--primary)]" />
                        画布修改提案（{actions.length} 项）
                      </span>
                      {msg.source === 'fallback' && (
                        <span className="rounded bg-[var(--gc-card-bg)] px-1.5 py-0.5 text-[9px] font-normal text-[var(--gc-muted)]">
                          本地规则引擎
                        </span>
                      )}
                    </div>
                    <ul className="space-y-1">
                      {actions.map((act, idx) => (
                        <li
                          key={idx}
                          className="rounded-lg border border-[var(--gc-border)] bg-[var(--gc-card-bg)] px-2 py-1 text-[11px] text-[var(--gc-text-secondary)]"
                        >
                          {describeCanvasAgentAction(act)}
                        </li>
                      ))}
                    </ul>
                    {msg.applied ? (
                      <div className="flex items-center justify-between rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-medium text-emerald-600">
                        <span className="flex items-center gap-1">
                          <Check className="h-3.5 w-3.5" />
                          已应用{msg.appliedSummary ? ` · ${msg.appliedSummary}` : ''}
                        </span>
                        <span className="text-[10px] opacity-80">可 Cmd+Z 撤销</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleApplyMessageActions(msg)}
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--primary)] py-1.5 text-xs font-medium text-[var(--primary-foreground)] shadow-sm transition-opacity hover:opacity-90"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        一键应用到画布
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-center gap-2 rounded-2xl border border-[var(--gc-border)] bg-[var(--gc-card-soft)] px-3 py-2 text-xs text-[var(--gc-muted)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--primary)]" />
            AI 导演正在分析画布与业务档案…
          </div>
        )}
      </div>

      {/* Bottom Sticky Chat Composer */}
      <div className="mt-2.5 shrink-0 border-t border-[var(--gc-border)] pt-2.5">
        <div className="flex items-end gap-1.5">
          <textarea
            aria-label="向 AI 导演发消息"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSend();
              }
            }}
            rows={2}
            placeholder={
              singleSelected
                ? '例如：帮我润色这个节点的提示词，或接一个下游视频节点…'
                : '输入创意需求、改稿指令或画布诊断问题（Enter 发送）…'
            }
            className="gravity-canvas-field min-w-0 flex-1 resize-none p-2 text-xs leading-relaxed"
          />
          <button
            type="button"
            disabled={sending || !input.trim()}
            onClick={() => void handleSend()}
            aria-label="发送导演指令"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--primary)] text-[var(--primary-foreground)] shadow-sm transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
