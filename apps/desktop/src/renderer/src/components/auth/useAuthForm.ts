import { useCallback, useEffect, useRef, useState } from "react";
import { emailState, isValidEmail, type EmailState } from "./emailRule";
import { passwordError } from "./passwordRule";

/** 错误分类:影响视觉(颜色/图标)和文案 */
export type AuthErrorKind = "field" | "network" | "server" | "unknown";

export interface AuthError {
  kind: AuthErrorKind;
  message: string;
}

/** 网络/服务端的典型文案 → 归类(本地启发式,不依赖后端错误码) */
function classifyError(raw: string): AuthError {
  const lower = raw.toLowerCase();
  if (
    lower.includes("network") ||
    lower.includes("fetch") ||
    lower.includes("timeout") ||
    lower.includes("econn") ||
    lower.includes("离线")
  ) {
    return { kind: "network", message: raw };
  }
  if (
    lower.includes("500") ||
    lower.includes("502") ||
    lower.includes("503") ||
    lower.includes("504") ||
    lower.includes("服务暂时") ||
    lower.includes("服务异常")
  ) {
    return { kind: "server", message: "服务端暂时不可用,请稍后再试" };
  }
  if (
    lower.includes("邮箱格式") ||
    lower.includes("密码") ||
    lower.includes("invalid") ||
    lower.includes("required")
  ) {
    return { kind: "field", message: raw };
  }
  return { kind: "unknown", message: raw };
}

interface UseAuthFormOptions {
  /** 是否需要密码字段(Login/Signup 需要,ForgotPassword 不需要) */
  needPassword?: boolean;
  /** 挂载时是否自动聚焦首个输入 */
  autoFocus?: boolean;
}

export interface UseAuthFormReturn {
  email: string;
  password: string;
  emailValidation: EmailState;
  passwordErrorMsg: string | null;
  busy: boolean;
  error: AuthError | null;
  setEmail: (v: string) => void;
  setPassword: (v: string) => void;
  /** 触发提交流程:先做客户端校验,失败返回 false;成功则执行 onSubmit 并管理 busy/error */
  submit: (onSubmit: (email: string, password: string) => Promise<void>) => Promise<boolean>;
  clearError: () => void;
  emailRef: React.RefObject<HTMLInputElement | null>;
  passwordRef: React.RefObject<HTMLInputElement | null>;
}

export function useAuthForm({
  needPassword = true,
  autoFocus = true,
}: UseAuthFormOptions = {}): UseAuthFormReturn {
  const [email, setEmailState] = useState("");
  const [password, setPasswordState] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthError | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) emailRef.current?.focus();
  }, [autoFocus]);

  const setEmail = useCallback((v: string) => {
    setEmailState(v);
    // 用户开始输入时清掉提交错误,避免错误信息残留
    setError(null);
  }, []);
  const setPassword = useCallback((v: string) => {
    setPasswordState(v);
    setError(null);
  }, []);

  const emailValidation = emailState(email);
  const passwordErrorMsg = needPassword && password ? passwordError(password) : null;

  const submit = useCallback(
    async (onSubmit: (email: string, password: string) => Promise<void>) => {
      if (busy) return false;
      // 客户端预校验
      if (!isValidEmail(email)) {
        setError({ kind: "field", message: "请输入有效的邮箱地址" });
        emailRef.current?.focus();
        return false;
      }
      if (needPassword && passwordError(password)) {
        setError({ kind: "field", message: passwordError(password) ?? "密码不符合要求" });
        passwordRef.current?.focus();
        return false;
      }
      setBusy(true);
      setError(null);
      try {
        await onSubmit(email.trim(), password);
        return true;
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        setError(classifyError(raw));
        // 失败后焦点回到对应字段
        const kind = classifyError(raw).kind;
        if (kind === "field" && passwordError(password)) passwordRef.current?.focus();
        else emailRef.current?.focus();
        return false;
      } finally {
        setBusy(false);
      }
    },
    [busy, email, password, needPassword],
  );

  const clearError = useCallback(() => setError(null), []);

  return {
    email,
    password,
    emailValidation,
    passwordErrorMsg,
    busy,
    error,
    setEmail,
    setPassword,
    submit,
    clearError,
    emailRef,
    passwordRef,
  };
}