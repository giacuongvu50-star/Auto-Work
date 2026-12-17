import { MailCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import AuthShell from "@/components/auth/AuthShell";
import "./preauth.css";

const RESEND_COOLDOWN_SEC = 60;

type ResetSentProps = {
  onBack: () => void;
  onResend: () => Promise<void>;
};

/** 重置密码邮件发送结果页(含重发冷却,防止用户狂点造成后端压力) */
export default function ResetSent({ onBack, onResend }: ResetSentProps) {
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SEC);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    timerRef.current = window.setInterval(() => {
      setCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, []);

  async function handleResend() {
    if (cooldown > 0 || busy) return;
    setBusy(true);setError(null);
    try {await onResend();setCooldown(RESEND_COOLDOWN_SEC);}
    catch(error){setError(error instanceof Error ? error.message : "重新申请失败，请稍后重试");}
    finally {setBusy(false);}
  }

  return (
    <AuthShell
      kicker="CHECK YOUR INBOX"
      title="重置请求已提交"
      subtitle="若该邮箱已注册，将收到重置邮件。链接30分钟内有效，请检查收件箱及垃圾邮件；完成后用新密码登录。"
      onBack={onBack}
    >
      <div style={{ display: "grid", placeItems: "center", margin: "26px 0 16px" }}>
        <MailCheck size={42} style={{ color: "#22c55e" }} />
      </div>
      {error && <p role="alert" className="gravity-form-error">{error}</p>}
      <button className="gravity-primary-button gravity-auth-submit" onClick={onBack}>
        返回登录
      </button>
      <button
        className="gravity-provider"
        onClick={() => void handleResend()}
        disabled={cooldown > 0 || busy}
        title={cooldown > 0 ? `请等待 ${cooldown} 秒后再试` : undefined}
      >
        {busy ? "正在申请…" : cooldown > 0 ? `重新发送(${cooldown}s)` : "重新发送"}
      </button>
    </AuthShell>
  );
}