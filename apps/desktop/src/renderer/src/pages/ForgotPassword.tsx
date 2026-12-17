import { ArrowRight, XCircle } from "lucide-react";
import type { FormEvent } from "react";
import AuthShell from "@/components/auth/AuthShell";
import { useAuthForm, type AuthError } from "@/components/auth/useAuthForm";
import "./preauth.css";

type ForgotPasswordProps = {
  onBack: () => void;
  onSent: (email:string) => void;
};

function ErrorBanner({ error }: { error: AuthError }) {
  return (
    <div className="gravity-form-error" data-kind={error.kind} role="alert">
      <span>{error.message}</span>
    </div>
  );
}

export default function ForgotPassword({ onBack, onSent }: ForgotPasswordProps) {
  // needPassword=false:只校验邮箱,不需要密码字段
  const f = useAuthForm({ needPassword: false });

  async function doSend(email: string, _password: string) {
    await window.gravity.auth.requestPasswordReset(email);
    onSent(email);
  }

  return (
    <AuthShell
      kicker="RESET PASSWORD"
      title="找回密码"
      subtitle="输入注册邮箱,我们将发送重置链接。"
      onBack={onBack}
    >
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void f.submit(doSend);
        }}
        noValidate
      >
        <label>
          邮箱地址
          <div className="gravity-field-wrap">
            <input
              ref={f.emailRef}
              type="email"
              placeholder="name@example.com"
              value={f.email}
              onChange={(e) => f.setEmail(e.target.value)}
              disabled={f.busy}
              data-validation={f.emailValidation === "empty" ? undefined : f.emailValidation}
              aria-invalid={f.emailValidation === "invalid"}
              aria-describedby={f.error?.kind === "field" ? "auth-error" : undefined}
              autoComplete="email"
            />
            {f.emailValidation !== "empty" && (
              <span className="gravity-field-status" data-state={f.emailValidation} aria-hidden>
                {f.emailValidation === "valid" ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                ) : (
                  <XCircle size={14} />
                )}
              </span>
            )}
          </div>
        </label>

        {f.error && (
          <div id="auth-error">
            <ErrorBanner error={f.error} />
          </div>
        )}

        <button type="submit" className="btn energy-btn gravity-auth-submit" disabled={f.busy}>
          {f.busy ? (
            <>
              <span className="gravity-spinner" aria-hidden />
              发送中…
            </>
          ) : (
            <>
              发送重置邮件 <ArrowRight size={16} />
            </>
          )}
        </button>

        <div className="gravity-auth-footer">
          想起密码了?
          <button type="button" className="gravity-form-link" onClick={onBack}>
            返回登录
          </button>
        </div>
      </form>
    </AuthShell>
  );
}