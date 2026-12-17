import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type LocalService = Awaited<ReturnType<typeof window.gravity.collection.localService>>;

export default function LocalServicePanel() {
  const [service, setService] = useState<LocalService | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let disposed = false;
    const check = async () => {
      try {
        const next = await window.gravity.collection.localService();
        if (!disposed) setService(next);
      } catch (reason) {
        if (!disposed) setError(reason instanceof Error ? reason.message : String(reason));
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 3000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, []);

  async function connect() {
    setBusy(true);
    setError("");
    try {
      setService(await window.gravity.collection.connectLocal());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  const status = busy ? "正在连接" : !service ? "正在检测" : !service.supported ? "暂不支持" : service.error ? "服务异常" : service.online ? "已连接" : service.listening ? "等待浏览器插件" : "服务未启动";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm font-medium">本地服务 · 自动获取</p>
          <p className="text-xs text-muted-foreground">自动识别本机连接，无需填写 IP 或端口。</p>
        </div>
        <Badge variant={service?.online ? "success" : "secondary"}>{status}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">采集与发布通过本机浏览器执行。首次使用需安装 Gravity 浏览器插件并完成配对；执行任务时会自动连接。</p>
      <Button variant="outline" onClick={() => void connect()} disabled={busy || !service?.supported || Boolean(service.error)}>
        {busy && <Loader2 className="animate-spin" />}
        {busy ? "正在连接浏览器…" : service?.online ? "检查连接" : "自动连接"}
      </Button>
      <p role="status" className="text-xs text-muted-foreground" aria-live="polite">
        {service?.error ? `${service.error}。请重启 Gravity 后重试。` : service?.online ? "本地浏览器插件已连接。" : error}
      </p>
      {service?.endpoint && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">本机连接详情</summary>
          <p className="mt-2 break-all">通信地址：{service.endpoint}</p>
        </details>
      )}
    </div>
  );
}
