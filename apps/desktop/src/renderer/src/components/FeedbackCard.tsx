import { useEffect, useState } from "react";
import { Check, Copy, LifeBuoy, Loader2, Mail, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface FeedbackContext {
  version: string;
  platform: string;
  userEmail: string | null;
}

const SEVERITIES = [
  { value: "bug", label: "问题反馈", hint: "崩溃 / 错数据 / 卡死" },
  { value: "feature", label: "功能建议", hint: "想要但没做的功能" },
  { value: "data", label: "数据异常", hint: "账号数据读不到 / 写不进" },
  { value: "other", label: "其他", hint: "通用反馈" },
] as const;

type Severity = (typeof SEVERITIES)[number]["value"];

async function loadContext(): Promise<FeedbackContext> {
  const [info, session] = await Promise.all([
    window.gravity.app.info(),
    window.gravity.auth.session(),
  ]);
  return {
    version: info.version,
    platform: info.platform,
    userEmail: session.email,
  };
}

function severityLabel(severity: Severity): string {
  return SEVERITIES.find((s) => s.value === severity)?.label ?? "问题反馈";
}

export function formatFeedbackReport(ctx: FeedbackContext, severity: Severity, message: string): {
  subject: string;
  body: string;
} {
  const tag = severityLabel(severity);
  const subject = `[Gravity v${ctx.version}][${tag}] 用户反馈`;
  const envLines = [
    "---",
    `类型：${tag}`,
    `客户端：Gravity v${ctx.version} (${ctx.platform})`,
    `账号状态：${ctx.userEmail ? ctx.userEmail : "本地模式（未登录云端）"}`,
  ];
  return {
    subject,
    body: `${message.trim()}\n\n${envLines.join("\n")}\n`,
  };
}

export function buildFeedbackMailto(ctx: FeedbackContext, severity: Severity, message: string): string {
  const { subject, body } = formatFeedbackReport(ctx, severity, message);
  return `mailto:feedback@gravitycn.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export default function FeedbackCard() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [severity, setSeverity] = useState<Severity>("bug");
  const [context, setContext] = useState<FeedbackContext | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && !context) {
      setLoading(true);
      loadContext()
        .then(setContext)
        .catch(() => setContext({ version: "?", platform: "?", userEmail: null }))
        .finally(() => setLoading(false));
    }
  }, [open, context]);

  function close() {
    setOpen(false);
    setMessage("");
    setCopied(false);
  }

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  function openMail() {
    if (!message.trim() || !context) return;
    const href = buildFeedbackMailto(context, severity, message);
    window.open(href, "_self");
  }

  async function copyFeedback() {
    if (!message.trim() || !context) return;
    const { subject, body } = formatFeedbackReport(context, severity, message);
    try {
      await navigator.clipboard?.writeText(`${subject}\n\n${body}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // 剪贴板不可用时静默忽略
    }
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <LifeBuoy className="size-4" /> 问题反馈与建议
          </CardTitle>
          <CardDescription>
            遇到异常、数据偏差或功能建议时，填写后可一键复制完整诊断信息，或通过本机邮件客户端直接发送。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            反馈邮箱：<span className="font-mono">feedback@gravitycn.com</span>
            <br />
            <span className="text-[11px]">自动附带版本号与系统环境（不含任何密钥）；遇到界面异常建议附上复现步骤。</span>
          </span>
          <Button onClick={() => setOpen(true)}>写反馈</Button>
        </CardContent>
      </Card>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="写反馈"
          className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <div className="w-full max-w-lg rounded-xl border border-border bg-background p-5 shadow-xl">
            <div className="mb-3 flex items-start justify-between">
              <div>
                <h2 className="text-base font-semibold">问题反馈与建议</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  填写后可一键复制到剪贴板（适合未配置本地邮箱客户端的用户），或直接唤起本机邮件客户端发送。
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭"
                className="text-muted-foreground/60 hover:text-foreground"
                onClick={close}
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label>问题类型</Label>
                <div className="flex flex-wrap gap-1.5">
                  {SEVERITIES.map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      onClick={() => setSeverity(s.value)}
                      className={
                        "rounded-md border px-2.5 py-1 text-xs transition-colors " +
                        (severity === s.value
                          ? "border-violet-500 bg-violet-50 text-violet-900 dark:bg-violet-500/20 dark:text-violet-100"
                          : "border-border bg-background hover:bg-muted/40")
                      }
                      title={s.hint}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="feedback-message">详细描述（必填）</Label>
                <Textarea
                  id="feedback-message"
                  rows={5}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={
                    severity === "bug"
                      ? "复现路径：打开 → 点击 X → 看到 Y；期望 Z，实际 W"
                      : severity === "data"
                        ? "账号：xxx，平台：xxx，字段：xxx，刷新前后差异"
                        : severity === "feature"
                          ? "使用场景：xxx，期望能力：xxx"
                          : "想告诉我们的内容…"
                  }
                />
              </div>

              {context && (
                <div className="rounded-md border border-border bg-muted/30 p-2.5 text-[11px] leading-5 text-muted-foreground">
                  <div className="font-medium text-foreground/80">自动附带的环境信息（脱敏）</div>
                  <div>类型：{severityLabel(severity)} · Gravity v{context.version} ({context.platform})</div>
                  <div>账号状态：{context.userEmail ?? "本地模式（未登录云端）"}</div>
                </div>
              )}
              {loading && (
                <div className="text-[11px] text-muted-foreground">
                  <Loader2 className="inline size-3 animate-spin" /> 加载环境信息…
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                取消
              </Button>
              <Button
                variant="outline"
                onClick={() => void copyFeedback()}
                disabled={!message.trim() || loading}
              >
                {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                {copied ? "已复制诊断内容" : "一键复制反馈"}
              </Button>
              <Button
                onClick={openMail}
                disabled={!message.trim() || loading}
              >
                <Mail className="size-3.5" /> 用邮件发送
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export const FeedbackCardInfo = { severities: SEVERITIES };
