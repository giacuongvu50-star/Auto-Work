/**
 * 告警事件类型 + 模板渲染(22- §5.4 + §5.5)
 *
 * 5 个事件 + 模板 key 映射。每模板接收 `vars`(对应 outbox.template_vars),
 * 返回 { subject, html, text }。HTML 极简(M3.1 抽 react-email 组件)。
 */

export type AlertEventType =
  | "quota.exhausted"
  | "quota.warning"
  | "subscription.renewal_failed"
  | "subscription.expired"
  | "payment.failed"
  | "plan.changed"
  | "invoice.issued"
  | "automation.failed";

export const ALERT_TEMPLATE_KEYS: Record<AlertEventType, string> = {
  "quota.exhausted": "quota_exhausted",
  "quota.warning": "quota_warning",
  "subscription.renewal_failed": "subscription_renewal_failed",
  "subscription.expired": "subscription_expired",
  "payment.failed": "payment_failed",
  "plan.changed": "plan_changed",
  "invoice.issued": "invoice_issued",
  "automation.failed": "automation_failed",
};

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

function escape(s: unknown): string {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!),
  );
}

function pct(used: unknown, limit: unknown): number {
  const u = Number(used) || 0;
  const l = Number(limit) || 1;
  return Math.min(100, Math.round((u / l) * 100));
}

export function renderAlert(eventType: AlertEventType, vars: Record<string, unknown>): RenderedEmail {
  switch (eventType) {
    case "quota.exhausted":
      return {
        subject: `Gravity · 配额已耗尽(${vars.quotaKind})`,
        text: `您的 ${vars.quotaKind} 配额已用完(${vars.usedValue}/${vars.limitValue} tokens)。下个周期 ${vars.periodEnd} 重置,或前往设置升级套餐。`,
        html: `<p>您的 <b>${escape(vars.quotaKind)}</b> 配额已用完(${escape(vars.usedValue)} / ${escape(vars.limitValue)} tokens)。</p><p>下个周期 <code>${escape(vars.periodEnd)}</code> 自动重置,或<a href="https://gravity.app/settings/billing">升级套餐</a>。</p>`,
      };
    case "quota.warning": {
      const ratio = Number(vars.ratio) || pct(vars.usedValue, vars.limitValue);
      return {
        subject: `Gravity · 配额已用 ${ratio}%(${vars.quotaKind})`,
        text: `您的 ${vars.quotaKind} 配额已用 ${ratio}%(${vars.usedValue}/${vars.limitValue} tokens)。`,
        html: `<p>您的 <b>${escape(vars.quotaKind)}</b> 配额已用 <b>${ratio}%</b>(${escape(vars.usedValue)} / ${escape(vars.limitValue)} tokens)。</p><p>接近上限,留意用量或<a href="https://gravity.app/settings/billing">升级套餐</a>。</p>`,
      };
    }
    case "subscription.renewal_failed":
      return {
        subject: "Gravity · 续费失败,请更新支付方式",
        text: `您的 ${vars.planId} 订阅续费失败(${vars.reason ?? "未知原因"})。请在 7 天内更新支付方式,否则订阅将过期。`,
        html: `<p>您的 <b>${escape(vars.planId)}</b> 订阅续费失败(${escape(vars.reason ?? "未知原因")})。</p><p>请在 7 天内<a href="https://gravity.app/settings/billing">更新支付方式</a>,否则订阅将过期。</p>`,
      };
    case "subscription.expired":
      return {
        subject: "Gravity · 订阅已过期",
        text: `您的 ${vars.planId} 订阅已过期。已切回 Free 档(1万 token/月)。重新订阅:https://gravity.app/settings/billing`,
        html: `<p>您的 <b>${escape(vars.planId)}</b> 订阅已过期。</p><p>已切回 Free 档(1万 token/月)。<a href="https://gravity.app/settings/billing">重新订阅</a>。</p>`,
      };
    case "payment.failed":
      return {
        subject: "Gravity · 支付失败",
        text: `支付失败(${vars.provider}/${vars.reason ?? "未知原因"})。请检查支付方式或联系客服。`,
        html: `<p>支付失败(${escape(vars.provider)} / ${escape(vars.reason ?? "未知原因")})。</p><p>请检查支付方式或<a href="https://gravity.app/settings/billing">联系客服</a>。</p>`,
      };
    case "plan.changed":
      return {
        subject: `Gravity · 套餐变更: ${vars.fromPlanId} → ${vars.toPlanId}`,
        text: `您的套餐已从 ${vars.fromPlanId} 变更为 ${vars.toPlanId}。新配额从下个周期生效。`,
        html: `<p>您的套餐已从 <b>${escape(vars.fromPlanId)}</b> 变更为 <b>${escape(vars.toPlanId)}</b>。</p><p>新配额从下个周期生效。</p>`,
      };
    case "invoice.issued":
      return {
        subject: `Gravity · 月度账单已生成(${vars.period})`,
        text: `您 ${vars.period} 的账单已生成。金额 ${vars.totalAmount},请在 7 天内完成支付。下载 PDF:https://gravity.app/billing/invoices/${vars.invoiceId}/pdf`,
        html: `<p>您 <b>${escape(vars.period)}</b> 的账单已生成。</p><p>金额:<b>${escape(vars.totalAmount)}</b></p><p>请在 7 天内完成支付:<a href="https://gravity.app/billing/invoices/${escape(vars.invoiceId)}/pdf">下载 PDF</a></p>`,
      };
    case "automation.failed":
      return {
        subject: `Gravity · 自动化任务失败(${vars.jobKind})`,
        text: `自动任务 ${vars.jobId} 失败(${vars.errorCode}):${vars.errorMessage}`,
        html: `<p>自动任务 <code>${escape(vars.jobId)}</code> 失败。</p><p>类型:<b>${escape(vars.jobKind)}</b> · 错误:<code>${escape(vars.errorCode)}</code></p><p>详情:${escape(vars.errorMessage)}</p><p><a href="https://gravity.app/admin/alerts/outbox">查看 outbox</a></p>`,
      };
  }
}
