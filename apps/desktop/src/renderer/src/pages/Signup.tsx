import { ArrowRight, CircleAlert, Eye, EyeOff, TriangleAlert, Wifi, XCircle } from "lucide-react";
import { useState, type FormEvent } from "react";
import AuthShell from "@/components/auth/AuthShell";
import { useAuthForm, type AuthError } from "@/components/auth/useAuthForm";
import { PASSWORD_PLACEHOLDER } from "@/components/auth/passwordRule";
import "./preauth.css";

type SignupProps = {
  onBack: () => void;
  onLogin: () => void;
  /** 可能异步(读工作台状态决定去 onboarding 还是直接工作台),失败会抛给表单层 */
  onSuccess: () => void | Promise<void>;
};

function ErrorBanner({ error }: { error: AuthError }) {
  const Icon = error.kind === "network" ? Wifi : error.kind === "server" ? TriangleAlert : CircleAlert;
  return (
    <div className="gravity-form-error" data-kind={error.kind} role="alert">
      <Icon className="gravity-error-icon" size={14} aria-hidden />
      <span>{error.message}</span>
    </div>
  );
}

export default function Signup({ onBack, onLogin, onSuccess }: SignupProps) {
  const f = useAuthForm();
  const [showPwd, setShowPwd] = useState(false);

  async function doRegister(email: string, password: string) {
    await window.gravity.auth.register(email, password);
    await onSuccess();
  }

  return (
    <AuthShell
      kicker="CREATE YOUR WORKSPACE"
      title="创建你的工作空间"
      subtitle="从一个账号开始，整理你的创作世界。"
      onBack={onBack}
      tabs={<><button type="button" onClick={onLogin}>登录</button><button type="button" aria-current="page">注册账号</button></>}
    >
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void f.submit(doRegister);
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

        <label>
          密码
          <div className="gravity-password-wrap">
            <input
              ref={f.passwordRef}
              type={showPwd ? "text" : "password"}
              placeholder={PASSWORD_PLACEHOLDER}
              value={f.password}
              onChange={(e) => f.setPassword(e.target.value)}
              disabled={f.busy}
              aria-invalid={!!f.passwordErrorMsg}
              aria-describedby={f.error?.kind === "field" ? "auth-error" : undefined}
              autoComplete="new-password"
            />
            <button
              type="button"
              className="gravity-password-toggle"
              onClick={() => setShowPwd((v) => !v)}
              aria-label={showPwd ? "隐藏密码" : "显示密码"}
              aria-pressed={showPwd}
            >
              {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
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
              创建中…
            </>
          ) : (
            <>
              创建账号 <ArrowRight size={16} />
            </>
          )}
        </button>

        <div className="gravity-auth-footer">
          已有账号?
          <button type="button" className="gravity-form-link" onClick={onLogin}>
            去登录
          </button>
        </div>
      </form>
    </AuthShell>
  );
}