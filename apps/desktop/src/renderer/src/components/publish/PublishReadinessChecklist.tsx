import { AlertCircle, Check, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ConnectionReadiness, ReadinessAction } from "./readiness";

export interface PublishReadinessChecklistProps {
  readiness: ConnectionReadiness;
  onOpenWizard?: () => void;
  onOpenAccounts?: () => void;
  onOpenSettings?: () => void;
  onFixContent?: () => void;
  onFixMedia?: () => void;
  onFixWork?: () => void;
  onFixAccountSelect?: () => void;
  onFixAccountProfile?: () => void;
  onOpenLogin?: () => void;
  onRetry?: () => void;
  className?: string;
}

function primaryFor(
  action: ReadinessAction | undefined,
  readiness: ConnectionReadiness,
  handlers: PublishReadinessChecklistProps,
): { label: string; run: () => void } | null {
  if (!action) return null;
  const pick = (run: (() => void) | undefined, label: string) => run ? { label, run } : null;
  switch (action) {
    case "wizard":
      return pick(handlers.onOpenWizard, readiness.mode === "publish" ? "连接并准备发布" : "连接并准备读取");
    case "accounts":
      return pick(handlers.onOpenAccounts, "去账号中心");
    case "settings":
      return pick(handlers.onOpenSettings, "去设置");
    case "content":
      return pick(handlers.onFixContent, "去审核文案");
    case "media":
      return pick(handlers.onFixMedia, "去准备素材");
    case "work":
      return pick(handlers.onFixWork, "选择作品");
    case "account-select":
      return pick(handlers.onFixAccountSelect, "选择账号");
    case "account-profile":
      return pick(handlers.onFixAccountProfile, "填写账号主页");
    case "login":
      return pick(handlers.onOpenLogin, "打开登录页");
    case "retry":
      return pick(handlers.onRetry, "重新检查");
    default:
      return null;
  }
}

/**
 * 发布 / 读取前的四项清单(docs/51 Phase A)。
 *
 * 只显示一个主按钮：当前缺的那一项。已经全部通过时不放按钮 —— 页面下方原有的
 * 「通过插件发布 / 读取并保存」才是主行动，不能在这里再造一个并排的下一步。
 */
export default function PublishReadinessChecklist({
  readiness,
  onOpenWizard,
  onOpenAccounts,
  onOpenSettings,
  onFixContent,
  onFixMedia,
  onFixWork,
  onFixAccountSelect,
  onFixAccountProfile,
  onOpenLogin,
  onRetry,
  className,
}: PublishReadinessChecklistProps) {
  // 连接状态还没拿到时不要把原有的发布面板挡住；真正读取失败才给一次重试。
  if (!readiness.known) {
    if (!readiness.error) return null;
    return <section className={cn("rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900", className)} role="alert" data-testid="publish-readiness">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{readiness.error}</span>
        {onRetry && <Button size="sm" variant="outline" onClick={onRetry}>重新检查</Button>}
      </div>
    </section>;
  }

  const primary = primaryFor(readiness.nextStep?.action, readiness, {
    readiness, onOpenWizard, onOpenAccounts, onOpenSettings, onFixContent, onFixMedia,
    onFixWork, onFixAccountSelect, onFixAccountProfile, onOpenLogin, onRetry,
  });
  const missing = readiness.steps.filter((step) => !step.ready).length;

  return <section className={cn("rounded-lg border border-border p-3", className)} data-testid="publish-readiness">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">{readiness.mode === "publish" ? "发布前准备" : "读取前准备"}</h3>
      <span className={cn("text-xs", readiness.ready ? "text-emerald-700" : "text-amber-700")} role="status">
        {readiness.ready ? "已就绪" : `还差 ${missing} 项`}
      </span>
    </div>
    <ol className="mt-2 grid gap-1.5 sm:grid-cols-2">
      {readiness.steps.map((step) => {
        const current = readiness.nextStep?.key === step.key;
        return <li
          key={step.key}
          data-step={step.key}
          aria-current={current ? "step" : undefined}
          className={cn(
            "flex items-start gap-2 rounded-md border px-2 py-1.5",
            step.ready ? "border-emerald-100 bg-emerald-50/60" : current ? "border-amber-300 bg-amber-50" : "border-border",
          )}
        >
          <span className={cn(
            "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full",
            step.ready ? "bg-emerald-600 text-white" : current ? "bg-amber-500 text-white" : "border border-muted-foreground/40 text-muted-foreground",
          )} aria-hidden="true">
            {step.ready ? <Check size={11} /> : current ? <AlertCircle size={11} /> : <Circle size={8} />}
          </span>
          <span className="min-w-0">
            <span className="block text-xs font-medium">{step.label}</span>
            <span className="block text-xs text-muted-foreground">{step.detail}</span>
          </span>
        </li>;
      })}
    </ol>
    {readiness.ready
      ? <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-xs text-muted-foreground">
            {readiness.mode === "collect" && !readiness.browser.online
              ? "服务端、账号和作品已选好；点击下方会尝试连接浏览器。"
              : "准备已就绪，继续用下方按钮。"}
          </p>
          {readiness.mode === "collect" && !readiness.browser.online && onOpenWizard && (
            <button type="button" className="text-xs text-violet-700 underline" onClick={onOpenWizard}>
              检查浏览器连接
            </button>
          )}
        </div>
      : <div className="mt-2 flex flex-wrap items-center gap-2">
          {primary && <Button size="sm" onClick={primary.run}>{primary.label}</Button>}
          {readiness.error && readiness.nextStep?.action !== "retry" && onRetry && (
            <Button size="sm" variant="outline" onClick={onRetry}>重新检查</Button>
          )}
        </div>}
    {readiness.error && <p className="mt-1 text-xs text-amber-700">{readiness.error}</p>}
  </section>;
}
