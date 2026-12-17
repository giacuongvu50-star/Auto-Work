import { ISSUE_AREA_LABELS, type DiagnosisIssue } from "@gravity/core";
import { AlertTriangle, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/**
 * Dogfooding 反馈(2026-09-10):诊断跳转后,落地页要有「这条 issue 来自哪里、要解决什么」的上下文。
 * 否则用户跳到陌生页(尤其是工作台自动开 ProfileCard)会愣一下 ——「我刚才点了啥?为啥编辑打开了?」
 * 落地页顶部紫色横幅显式声明:
 * - 来源(产品诊断 · 哪个 area · 严重度)
 * - 问题(issue.detail)
 * - 建议(issue.suggestion)
 * - 关闭按钮(看完就关,不挡后续操作)
 *
 * 颜色选择:Dogfooding 第二轮反馈(2026-09-10 下午):黄色看起来像"出错/警告",但
 * 这条 banner 是「AI 给你诊断建议」的中性上下文,不是报错。紫色(Gravity 品牌色)更贴
 * 「这是你的诊断师在说话」的产品语义,避免跟 amber 的"出错了"混淆。
 * 与已有 banner 的角色分工:
 * - amber:错误 / 警告(LoadErrorBar / ConsentDialog / CollectionPanel 保存受阻原因)
 * - orange:高意向评论 / 紧急待办(comment-followup-banner)
 * - violet:诊断上下文(本组件)
 *
 * 位置:在 App.tsx 渲染在 <main> 顶部、所有目标页之前 —— 不需要每个目标页各自实现。
 * 关闭行为:App.tsx setHighlightedIssue(null),后续页面切换 banner 自动消失。
 */
export default function HighlightedIssueBanner({ issue, onClose }: { issue: DiagnosisIssue; onClose: () => void }) {
  const severityTone =
    issue.severity === "high" ? "destructive" : issue.severity === "medium" ? "warning" : "secondary";
  const severityText = issue.severity === "high" ? "高" : issue.severity === "medium" ? "中" : "低";
  return (
    <div
      data-testid="diagnosis-issue-banner"
      className="mx-auto mt-3 flex max-w-4xl items-start gap-3 rounded-md border border-violet-300 bg-violet-50 px-4 py-2.5 text-sm text-violet-900"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-violet-700" />
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-violet-700/80">来自产品诊断</span>
          <Badge variant={severityTone}>{ISSUE_AREA_LABELS[issue.area] ?? issue.area} · {severityText}优先级</Badge>
        </div>
        <p className="selectable mt-1 leading-6">{issue.detail}</p>
        {issue.suggestion && (
          <p className="selectable mt-0.5 text-xs leading-5 text-violet-800/90">建议:{issue.suggestion}</p>
        )}
      </div>
      <button
        type="button"
        aria-label="关闭"
        className="text-violet-700/60 hover:text-violet-900"
        onClick={onClose}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
