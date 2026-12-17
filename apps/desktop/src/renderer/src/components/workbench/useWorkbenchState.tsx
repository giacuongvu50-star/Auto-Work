import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { RecomputeStatusView, WbState } from "./StatePanel";

interface WorkbenchStateValue {
  state: WbState | null;
  error: string | null;
  /** 重新拉取;同一时刻的重复调用会合并为一次 IPC */
  refresh: () => Promise<void>;
  /** 直接消费 IPC 返回的新状态(confirmStrategy / updateProfile 都会返回),省掉一次回拉 */
  apply: (next: WbState) => void;
}

const WorkbenchStateContext = createContext<WorkbenchStateValue | null>(null);

/**
 * 工作台状态的**唯一**订阅点(issue #64)。
 * 此前每个页面各挂一个 hook 实例,`state-changed` 一次事件被多份实例各拉一次;
 * API 模式下 `workbench:state` 响应含全部聊天消息,是重响应,重复拉取代价明显。
 * 挂在 AppShell 外层,整个应用共用一份。
 *
 * 评审 #XXX:额外订阅 `recompute-status-changed` 事件 + 拉取 `recomputeStatus`,
 * 让 RecomputeIndicator(全局)能跨页面显示重算进度。
 */
export function WorkbenchStateProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<WbState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const revision = useRef(0);

  const refresh = useCallback(async () => {
    // 同一时刻的多个触发源(事件 + 页面主动刷新)合并成一次请求
    if (inflight.current) return inflight.current;
    const generation = revision.current;
    const task = (async () => {
      try {
        // 并行拉主状态 + 重算进度(后者是 fire-and-forget IPC 后的残留状态)
        const [main, recomputeStatus] = await Promise.all([
          window.gravity.workbench.state() as Promise<Omit<WbState, "recomputeStatus">>,
          (window.gravity.workbench.recomputeStatus() as Promise<RecomputeStatusView | null>)
            .catch((err) => {
              console.warn("[gravity] 重算进度读取失败:", err);
              return null;
            }),
        ]);
        if (generation !== revision.current) return;
        setState({ ...main, recomputeStatus });
        setError(null);
      } catch (err) {
        if (generation !== revision.current) return;
        // 保留上次成功的数据,同时明确提示失败并允许用户重试。
        console.warn("[gravity] 工作台状态读取失败:", err);
        setError(err instanceof Error ? err.message : String(err));
      }
    })().finally(() => {
      if (generation === revision.current) inflight.current = null;
    });
    inflight.current = task;
    return task;
  }, []);

  const apply = useCallback((next: WbState) => setState(next), []);

  useEffect(() => {
    void refresh();
    const off = window.gravity.chat.onEvent((event) => {
      if (event.type === "state-changed") {
        // 新建 / 切换必须刷新新空间，不能复用仍在途的旧空间请求。
        if (event.chatReset) {
          revision.current++;
          inflight.current = null;
          setState(null);
          setError(null);
        }
        void refresh();
      } else if (event.type === "recompute-status-changed") {
        // 只更新 recomputeStatus,避免重拉主状态(主状态由 state-changed 触发)
        setState((prev) => (prev ? { ...prev, recomputeStatus: event.status } : prev));
      }
    });
    return off;
  }, [refresh]);

  const value = useMemo(() => ({ state, error, refresh, apply }), [state, error, refresh, apply]);
  return <WorkbenchStateContext.Provider value={value}>{children}</WorkbenchStateContext.Provider>;
}

/** 工作台状态:诊断 / 策略 / 指挥中心 / 对话页共用同一份,不各自拉取 */
export function useWorkbenchState(): WorkbenchStateValue {
  const ctx = useContext(WorkbenchStateContext);
  if (!ctx) throw new Error("useWorkbenchState 必须在 WorkbenchStateProvider 内使用");
  return ctx;
}
