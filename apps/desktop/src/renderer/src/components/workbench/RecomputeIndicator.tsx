import { useEffect, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { useWorkbenchState } from "@/components/workbench/useWorkbenchState";

/**
 * 评审 #XXX:跨页面的重算进度指示器。
 *
 * 挂在 App 顶层(任何页面之上),订阅 useWorkbenchState.recomputeStatus:
 *   - running → 显示 spinner + 提示「正在重新生成策略/计划...」
 *   - error → 显示错误 + 关闭按钮(下次刷新或下次重算会清掉)
 *   - null → 不渲染
 *
 * 用户切到任何页面,指示器都跟过去(主进程 status 跟 renderer 状态在 WorkbenchStateProvider 里),
 * 不再像 StaleBanner 那样随页面 unmount 消失。
 */
export default function RecomputeIndicator() {
  const { state } = useWorkbenchState();
  const [dismissedError, setDismissedError] = useState<string | null>(null);

  const status = state?.recomputeStatus ?? null;

  // 状态从 error 变成 null 时清掉 dismissed 标记
  useEffect(() => {
    if (status === null) setDismissedError(null);
  }, [status]);

  if (!status) return null;

  const label = status.kind === "strategy" ? "策略" : "计划";
  const verb = status.kind === "strategy" ? "重新生成策略" : "重新生成计划";

  if (status.status === "running") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm text-[#5b21b6] shadow-lg"
      >
        <Loader2 className="size-4 animate-spin" />
        <span>
          正在{verb}…
          <span className="ml-1 text-xs text-muted-foreground">(LLM 响应较慢,可切到其他页面)</span>
        </span>
      </div>
    );
  }

  // status.status === "error"
  if (dismissedError === status.error) return null;
  return (
    <div
      role="alert"
      className="fixed bottom-4 right-4 z-50 flex max-w-sm items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 shadow-lg"
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">{label}重算失败</div>
        <div className="mt-0.5 break-words text-xs">{status.error}</div>
      </div>
      <button
        type="button"
        onClick={() => setDismissedError(status.error)}
        className="shrink-0 text-xs text-red-700 underline underline-offset-2"
      >
        关闭
      </button>
    </div>
  );
}
