import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ChatSelection, ChatViewContext } from "@gravity/core";

/**
 * 「用户现在在看什么」—— 就地对话的上下文来源(docs/43 §2.2 / §2.4)。
 *
 * 两部分:
 * - **页面**:由 `AppShell` 在切页时上报,永远有值;
 * - **选中对象**:由各页上报(`useReportSelection`),没有就是没有 —— 那不是故障,
 *   只是「在这一页上没选中具体东西」,合伙人照样能答(在数据中心问「为什么掉了」
 *   与在审核中心问,意思本来就不同)。
 *
 * ⚠️ **它只是当下的快照**,不是会话状态。发消息时取一次、随那条消息走
 * (`ChatProvider.send`),之后再变也不回头改已经发出去的那句 —— 理由见
 * `@gravity/core` 的 `chat-context.ts` 文件头。
 */
interface ViewContextValue {
  context: ChatViewContext;
  setPage: (page: string) => void;
  /** 上报 / 清除当前选中对象;传 null 表示「这一页现在没有选中的东西」 */
  setSelection: (selection: ChatSelection | null) => void;
}

const ViewContext = createContext<ViewContextValue | null>(null);

export function ViewContextProvider({ initialPage = "chat", children }: { initialPage?: string; children: ReactNode }) {
  const [page, setPageState] = useState(initialPage);
  const [selection, setSelectionState] = useState<ChatSelection | null>(null);

  const setPage = useCallback((next: string) => {
    setPageState((prev) => {
      // 切页就把选中对象清掉:上一页选中的那篇稿子,在这一页没有意义 ——
      // 留着会让「这个」指向一个用户已经看不见的东西
      if (prev !== next) setSelectionState(null);
      return next;
    });
  }, []);

  const setSelection = useCallback((next: ChatSelection | null) => {
    setSelectionState((prev) => {
      // 同一个对象重复上报不触发渲染(各页是在 effect 里报的,依赖稍一抖就会重报)
      if (prev?.kind === next?.kind && prev?.id === next?.id && prev?.label === next?.label) return prev;
      return next;
    });
  }, []);

  const value = useMemo<ViewContextValue>(
    () => ({ context: selection ? { page, selection } : { page }, setPage, setSelection }),
    [page, selection, setPage, setSelection],
  );

  return <ViewContext.Provider value={value}>{children}</ViewContext.Provider>;
}

export function useViewContext(): ViewContextValue {
  const ctx = useContext(ViewContext);
  if (!ctx) throw new Error("useViewContext 必须在 ViewContextProvider 内使用");
  return ctx;
}

/**
 * 页面用它上报「当前选中的是哪个对象」。
 *
 * 传 null 表示没选中。**卸载时自动清掉** —— 否则离开这一页之后,合伙人还以为你盯着
 * 那篇稿子(而那正是「AI 改错了另一篇」的成因)。
 */
export function useReportSelection(selection: ChatSelection | null): void {
  const { setSelection } = useViewContext();
  const { kind, id, label } = selection ?? {};
  useEffect(() => {
    setSelection(kind && id !== undefined ? { kind, id, label: label ?? "" } : null);
    return () => setSelection(null);
  }, [kind, id, label, setSelection]);
}
