/**
 * Resend Mailer(22- §5.5)
 *
 * HTTP 调 https://api.resend.com/emails。开发/测试可用控制台，生产缺配置明确失败。
 */

export interface Mailer {
  send(opts: { to: string; subject: string; html: string; text: string; idempotencyKey?: string }): Promise<{ id: string }>;
}

export class ResendMailer implements Mailer {
  constructor(
    private apiKey: string,
    private from = "Gravity <noreply@gravity.app>",
  ) {}

  async send(opts: { to: string; subject: string; html: string; text: string; idempotencyKey?: string }) {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      signal: AbortSignal.timeout(30_000),
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
        ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: this.from,
        to: opts.to,
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
      }),
    });
    if (!r.ok) {
      const body = await r.text().catch(() => "");
      throw new Error(`Resend ${r.status}: ${body.slice(0, 200)}`);
    }
    const json = (await r.json()) as { id: string };
    if (!json.id || typeof json.id !== "string") throw new Error("邮件服务未返回发送凭据");
    return { id: json.id };
  }
}

/** Console 占位(无 RESEND_API_KEY 时用) */
export class ConsoleMailer implements Mailer {
  async send(opts: { to: string; subject: string; html: string; text: string; idempotencyKey?: string }) {
    console.log(`[alerts/console-mailer] to=${opts.to} subject="${opts.subject}"`);
    console.log(`[alerts/console-mailer] text=${opts.text.slice(0, 200)}`);
    return { id: `console_${Date.now()}` };
  }
}

export function getMailer(): Mailer {
  const key = process.env.RESEND_API_KEY;
  if (key) return new ResendMailer(key);
  if (process.env.NODE_ENV === "production") throw new Error("生产邮件服务未配置，告警尚未发送");
  return new ConsoleMailer();
}
