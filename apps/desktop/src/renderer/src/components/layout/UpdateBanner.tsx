import { useEffect, useState } from "react";
import { Download, Loader2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * 应用内自动更新提示条：订阅主进程静默检查推送的新版本、下载进度与错误事件。
 * 未发现新版本或用户手动关闭时不渲染，零侵入。
 */
export default function UpdateBanner() {
  const [available, setAvailable] = useState<{ version: string; currentVersion: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [downloadedVersion, setDownloadedVersion] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const api = window.gravity?.autoUpdate;
    if (!api) return;
    const offs = [
      api.onUpdateAvailable?.((payload) => {
        setAvailable(payload);
        setDownloadedVersion(null);
        setError(null);
        setDismissed(false);
      }),
      api.onDownloadProgress?.(({ percent }) => {
        setDownloading(true);
        setProgress(Math.max(0, Math.min(100, Math.round(percent))));
      }),
      api.onUpdateDownloaded?.(({ version }) => {
        setDownloading(false);
        setProgress(100);
        setDownloadedVersion(version);
      }),
      api.onError?.(({ message }) => {
        setDownloading(false);
        setError(message);
      }),
    ];
    return () => {
      for (const off of offs) off?.();
    };
  }, []);

  if (dismissed || (!available && !downloadedVersion)) return null;

  const targetVersion = downloadedVersion ?? available?.version ?? "";

  async function handleUpgrade() {
    if (downloading) return;
    const fn = window.gravity?.autoUpdate?.downloadAndInstall;
    if (!fn) return;
    setDownloading(true);
    setError(null);
    setProgress(0);
    try {
      const res = await fn();
      if (!res.ok) {
        setDownloading(false);
        setError(res.error ?? "更新下载失败，请稍后重试。");
      }
    } catch (err) {
      setDownloading(false);
      setError(err instanceof Error ? err.message : "更新下载失败，请稍后重试。");
    }
  }

  return (
    <div
      role="status"
      data-testid="auto-update-banner"
      className="mx-auto mt-3 flex max-w-4xl flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-accent/80 px-4 py-2.5 text-sm text-foreground shadow-sm"
    >
      <Sparkles className="size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-medium">
            {downloadedVersion
              ? `新版本 v${downloadedVersion} 已下载完成，即将重启安装`
              : `发现引力场新版本 v${targetVersion}`}
          </span>
          {available?.currentVersion && !downloadedVersion && (
            <span className="text-xs text-muted-foreground">当前 v{available.currentVersion}</span>
          )}
        </div>
        {downloading && progress !== null && (
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
              <div
                className="h-full rounded-full bg-primary transition-all duration-200"
                style={{ width: `${Math.max(4, progress)}%` }}
              />
            </div>
            <span className="text-xs tabular-nums text-muted-foreground">{progress}%</span>
          </div>
        )}
        {error && <p className="mt-1 text-xs text-destructive">{error}</p>}
      </div>
      {!downloadedVersion && (
        <Button
          type="button"
          size="sm"
          disabled={downloading}
          onClick={() => void handleUpgrade()}
        >
          {downloading ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
          {downloading ? "正在下载更新…" : "立即下载并升级"}
        </Button>
      )}
      <button
        type="button"
        aria-label="稍后提醒更新"
        onClick={() => setDismissed(true)}
        className="rounded-md p-1 text-muted-foreground hover:bg-background/60 hover:text-foreground"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
