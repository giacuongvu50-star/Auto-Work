import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface StaleBannerProps {
  kind: "strategy" | "plan";
  /** 由 computeStaleness 算出的标记;stale=false 时整个组件不渲染 */
  stale: { stale: boolean; reasons: string[] };
  /** 调 IPC 重算的函数;fire-and-forget(立即返,后台跑 LLM)。
   * 全局 RecomputeIndicator 订阅 recomputeStatus 显示进度。 */
  onRecompute: () => Promise<unknown>;
}

/**
 * 评审 #XXX:档案 / 诊断 改动后,strategy / plan 过期提示 + 重算按钮。
 *
 * 仅 stale=true 时渲染(否则返回 null,不占空间)。
 * 显示原因列表(让用户理解为什么) + 「重新生成」按钮(走 IPC,fire-and-forget)。
 *
 * 注:不再有本地 busy / error 状态 —— 重算是 fire-and-forget,全局 RecomputeIndicator
 * 负责显示跨页面进度;用户切到其他页面也能看到 spinner。
 */
export default function StaleBanner({ kind, stale, onRecompute }: StaleBannerProps) {
  if (!stale.stale) return null;

  const label = kind === "strategy" ? "策略" : "计划";
  const buttonLabel = kind === "strategy" ? "重新生成策略" : "重新生成计划";

  return (
    <div
      role="status"
      className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium">当前{label}可能已过期</div>
          {stale.reasons.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs">
              {stale.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          // 不再有本地 busy:点完即返回,工作后台跑 + 全局 indicator 显示
          onClick={() => void onRecompute()}
        >
          <RefreshCw className="size-3.5" />
          <span className="ml-1">{buttonLabel}</span>
        </Button>
      </div>
    </div>
  );
}
