import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * 加载失败提示条(issue #56)。
 *
 * 页面数据拉取失败时必须显式告知,而不是渲染空列表 —— 否则用户无法区分
 * 「还没有内容」和「服务不可用」,后者会被当成前者忽略掉。
 */
export default function LoadErrorBar({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">数据加载失败,当前显示的内容可能不完整</div>
        <div className="selectable mt-0.5 break-all text-xs text-amber-800/80">{message}</div>
      </div>
      <Button size="sm" variant="outline" onClick={onRetry}>
        重试
      </Button>
    </div>
  );
}
