import { ISSUE_AREA_LABELS, type DiagnosisIssue } from "@gravity/core";
import { Activity, ArrowRight, ClipboardCheck, MessageSquare, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Page } from "@/components/layout/nav-data";
import { useWorkbenchState } from "@/components/workbench/useWorkbenchState";

interface ProductDiagnosisProps {
  embedded?: boolean;
  onNavigate: (page: Page, issue?: DiagnosisIssue | null) => void;
}

const READINESS_LABEL: Record<string, { text: string; tone: "success" | "warning" | "destructive" }> = {
  ready: { text: "可以开推", tone: "success" },
  risky: { text: "有隐患，可边推边改", tone: "warning" },
  not_ready: { text: "建议先整改", tone: "destructive" },
};

const AREA_DEFAULT_ACTION: Record<string, { label: string; route: Page }> = {
  positioning: { label: "去调差异化", route: "chat" },
  pricing: { label: "去改定价", route: "chat" },
  landing: { label: "去看落地页素材", route: "assets" },
  onboarding: { label: "去设置", route: "settings" },
  content: { label: "去生成内容", route: "workshop" },
  other: { label: "去工作台看档案", route: "chat" },
};

export default function ProductDiagnosis({ onNavigate, embedded=false }: ProductDiagnosisProps) {
  const { state } = useWorkbenchState();
  if (!state) return null;

  const profile = state.profile;
  const diagnosis = state.diagnosis;
  const hasProduct = profile?.kind === "product";
  const priority: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const issues = hasProduct ? [...(diagnosis?.issues ?? [])].sort((a, b) => (priority[a.severity] ?? 3) - (priority[b.severity] ?? 3)) : [];
  const highIssues = issues.filter((issue) => issue.severity === "high").length;
  const actions = issues.filter((issue) => Boolean(issue.suggestionAction ?? AREA_DEFAULT_ACTION[issue.area]));

  return (
    <div className={embedded ? "gravity-planning-report space-y-5" : "gravity-content-page mx-auto max-w-[1540px] space-y-5 px-8 py-8"}>
      <div className="gravity-page-hero">
        <div>{!embedded && <span className="gravity-page-eyebrow">GROWTH WORKSPACE</span>}{embedded ? <h2>完整产品诊断</h2> : <h1>产品诊断</h1>}<p>评估产品准备度，优先解决真正影响增长的问题。</p></div>
        <Button onClick={() => onNavigate("chat")}><MessageSquare className="size-4" /> {diagnosis ? "前往对话" : "开始诊断"}</Button>
      </div>

      {!hasProduct ? (
        <Card className="gravity-empty-panel border-dashed"><CardContent className="py-14 text-center"><Activity className="mx-auto size-8 text-primary" /><h2 className="mt-4 text-lg font-bold">先建立产品档案</h2><p className="mt-2 text-sm text-muted-foreground">在工作台介绍你的产品、目标用户和增长目标，诊断结果会显示在这里。</p><Button className="mt-5" onClick={() => onNavigate("chat")}>去对话建档 <ArrowRight className="size-4" /></Button></CardContent></Card>
      ) : (
        <>
          <div className="gravity-metric-grid grid grid-cols-2 gap-4 xl:grid-cols-4">
            {[
              { label: "整体就绪度", value: diagnosis ? READINESS_LABEL[diagnosis.readiness]?.text ?? diagnosis.readiness : "待诊断", note: profile.name, tone: "purple", icon: Activity },
              { label: "产品档案", value: profile.name, note: "当前诊断对象", tone: "mint", icon: ShieldCheck },
              { label: "待解决问题", value: diagnosis ? `${issues.length} 项` : "—", note: highIssues ? `其中 ${highIssues} 项高优先级` : "按影响程度查看", tone: "amber", icon: ClipboardCheck },
              { label: "建议行动", value: diagnosis ? `${actions.length} 步` : "—", note: "可进入对应工作区", tone: "blue", icon: Sparkles },
            ].map(({ label, value, note, tone, icon: Icon }) => (
              <Card key={label} className={`gravity-metric-card ${tone}`}><CardContent><span className="gravity-metric-symbol"><Icon className="size-4" /></span><span className="gravity-metric-name">{label}</span><strong title={value}>{value}</strong><small>{note}</small></CardContent></Card>
            ))}
          </div>

          {!diagnosis ? (
            <Card className="gravity-empty-panel"><CardContent className="py-10"><h2 className="text-lg font-bold">还没有诊断结果</h2><p className="mt-2 text-sm text-muted-foreground">回到工作台对话，输入“帮我诊断”，完成后这里会显示问题与建议。</p><Button className="mt-5" onClick={() => onNavigate("chat")}>前往工作台 <ArrowRight className="size-4" /></Button></CardContent></Card>
          ) : (
            <>
              <Card className="gravity-diagnosis-summary"><CardHeader className="flex-row items-center justify-between space-y-0"><CardTitle>诊断结论</CardTitle><Badge variant={READINESS_LABEL[diagnosis.readiness]?.tone ?? "secondary"}>{READINESS_LABEL[diagnosis.readiness]?.text ?? diagnosis.readiness}</Badge></CardHeader><CardContent><p className="selectable text-sm leading-7">{diagnosis.summary}</p></CardContent></Card>
              <div className="gravity-content-grid grid gap-4 xl:grid-cols-[1.8fr_1fr]">
                <Card><CardHeader><CardTitle>关键问题</CardTitle><p className="text-sm text-muted-foreground">先处理影响最大的环节</p></CardHeader><CardContent className="gravity-diagnosis-list">
                  {issues.length === 0 ? <p className="text-sm text-muted-foreground">当前诊断没有列出待解决问题。</p> : issues.map((issue, index) => {
                    const action = issue.suggestionAction ?? AREA_DEFAULT_ACTION[issue.area];
                    return <div className="gravity-diagnosis-row" key={`${issue.area}-${index}`}><span className="gravity-diagnosis-row-icon"><Activity className="size-4" /></span><div><div className="flex flex-wrap items-center gap-2"><strong>{ISSUE_AREA_LABELS[issue.area] ?? issue.area}</strong><Badge variant={issue.severity === "high" ? "destructive" : issue.severity === "medium" ? "warning" : "secondary"}>{issue.severity === "high" ? "高优先级" : issue.severity === "medium" ? "中优先级" : "低优先级"}</Badge></div><p className="selectable mt-1 text-sm text-muted-foreground">{issue.detail}</p>{issue.suggestion && <p className="selectable mt-1 text-sm text-muted-foreground">建议：{issue.suggestion}</p>}{action && <Button variant="outline" size="sm" className="mt-3" onClick={() => onNavigate(action.route as Page, issue)}>{action.label} <ArrowRight className="size-3" /></Button>}</div></div>;
                  })}
                </CardContent></Card>
                <Card><CardHeader><CardTitle>建议执行顺序</CardTitle><p className="text-sm text-muted-foreground">每一步都可以进入对应工作区</p></CardHeader><CardContent className="gravity-diagnosis-list">
                  {actions.length === 0 ? <p className="text-sm text-muted-foreground">暂无需要跳转处理的行动。</p> : actions.map((issue, index) => { const action = issue.suggestionAction ?? AREA_DEFAULT_ACTION[issue.area]; return <button type="button" className="gravity-diagnosis-action" key={`${issue.area}-${index}`} onClick={() => onNavigate(action.route as Page, issue)}><span>{String(index + 1).padStart(2, "0")}</span><div><strong>{action.label}</strong><small>{issue.suggestion || issue.detail}</small></div><ArrowRight className="size-4 shrink-0" /></button>; })}
                </CardContent></Card>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
