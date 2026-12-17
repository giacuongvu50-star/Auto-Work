import { ArrowRight, CircleAlert, Eye, EyeOff, TriangleAlert, Wifi, XCircle } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import AuthShell from "@/components/auth/AuthShell";
import { useAuthForm, type AuthError } from "@/components/auth/useAuthForm";
import "./preauth.css";

type LoginProps = {
  onBack: () => void;
  onSignup: () => void;
  onForgot: () => void;
  onSuccess: () => void;
  /**
   * 启动时的「登录状态检查」失败 —— 主进程 storage 异常,或**服务端不可达**
   * (`resolveSession` 在 apiMode 下会拿令牌去探服务端,探不通就 reject)。
   *
   * 这个状态必须显示在**登录页**上:检查失败的绝大多数原因是服务端没起,
   * 而用户的下一步动作就是重试或重新登录 —— 把人丢到营销页等于让他先穿过
   * 一屏产品介绍再自己找入口(2026-09-22 用户反馈)。
   */
  sessionError?: boolean;
  onRetrySession?: () => void;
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

export default function Login({
  onBack,
  onSignup,
  onForgot,
  onSuccess,
  sessionError,
  onRetrySession,
}: LoginProps) {
  const f = useAuthForm();
  const [showPwd, setShowPwd] = useState(false);
  const [isLocalOnly, setIsLocalOnly] = useState(false);

  useEffect(() => {
    let alive = true;
    window.gravity?.settings?.apiUrl?.().then((v) => {
      if (alive) setIsLocalOnly(!v?.effective);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  async function doSignIn(email: string, password: string) {
    await window.gravity.auth.signIn(email, password);
    onSuccess();
  }

  return (
    <AuthShell
      kicker="WELCOME BACK"
      title={isLocalOnly ? "欢迎使用 Gravity" : "很高兴，再次见到你。"}
      subtitle={
        isLocalOnly
          ? "当前为本机离线模式：已有本地账号可直接登录，首次使用请点上方「注册账号」创建本地空间。"
          : "登录后继续创作；首次使用请点上方「注册账号」创建本地工作空间。"
      }
      onBack={onBack}
      tabs={<><button type="button" aria-current="page">登录</button><button type="button" onClick={onSignup}>注册账号</button></>}
    >
      {sessionError && (
        <div className="gravity-form-error" data-kind="network" role="alert">
          <Wifi className="gravity-error-icon" size={14} aria-hidden />
          <span>
            登录状态检查失败 —— 多半是服务端没启动。可重试,或直接登录。
            {onRetrySession && (
              <button type="button" className="gravity-form-link" onClick={onRetrySession}>
                重试
              </button>
            )}
          </span>
        </div>
      )}
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void f.submit(doSignIn);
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
              placeholder="请输入密码"
              value={f.password}
              onChange={(e) => f.setPassword(e.target.value)}
              disabled={f.busy}
              aria-invalid={!!f.passwordErrorMsg}
              aria-describedby={f.error?.kind === "field" ? "auth-error" : undefined}
              autoComplete="current-password"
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

        {!isLocalOnly && (
          <div className="gravity-form-links">
            <button type="button" className="gravity-form-link" onClick={onForgot}>
              忘记密码
            </button>
          </div>
        )}

        {f.error && (
          <div id="auth-error">
            <ErrorBanner error={f.error} />
          </div>
        )}

        <button type="submit" className="btn energy-btn gravity-auth-submit" disabled={f.busy}>
          {f.busy ? (
            <>
              <span className="gravity-spinner" aria-hidden />
              登录中…
            </>
          ) : (
            <>
              登录 <ArrowRight size={16} />
            </>
          )}
        </button>

        <div className="gravity-auth-footer">
          还没有账号?
          <button type="button" className="gravity-form-link" onClick={onSignup}>
            去创建
          </button>
        </div>
      </form>
    </AuthShell>
  );
}