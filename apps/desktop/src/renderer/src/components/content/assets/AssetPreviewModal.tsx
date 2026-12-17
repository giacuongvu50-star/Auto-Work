import { useEffect, useRef, useState } from "react";
import type { Asset } from "@gravity/core";
import { Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PLACEHOLDER_TAG, fileUrl } from "@/lib/fileUrl";

/**
 * 素材大图预览(点缩略图打开)。
 *
 * 这就是 `AssetLibrary` 顶上那条注释说的 **PreviewModal**(评审 #245)——它当时被挂给了
 * 视频链,一直没进 main,于是缩略图只能就地看个小的、想看清得自己去翻 userData 目录。
 *
 * **只服务图片 / 截图** —— 这是它存在的理由:缩略图看个大概,点开看清细节。
 * 视频不从这里走:就地预览已经给了「用系统播放器打开」(应用内放不了 H.264,弹层里再摆一次
 * 同一个按钮只是多一次点击)。所以**别给它加视频分支**,那条路走不到。
 * 占位产物同理:明说没有可看的内容,不摆一个能点但点开是空的入口。
 */
export default function AssetPreviewModal({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const downloading = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function download() {
    if (downloading.current) return;
    downloading.current = true; setBusy(true); setMessage(""); setError("");
    try {
      const result = await window.gravity.assets.exportImage(asset.id);
      if (!result.canceled) setMessage("原图已保存");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "") : "下载失败，请重新选择保存位置。");
    } finally { downloading.current = false; setBusy(false); }
  }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    const controls = () => Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], [tabindex="0"]') ?? []);
    (controls()[0] ?? dialog.current)?.focus();
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); }
      if (event.key === "Tab") {
        const items = controls(), first = items[0], last = items[items.length - 1];
        if (!first) { event.preventDefault(); dialog.current?.focus(); }
        else if (event.shiftKey && (document.activeElement === first || !dialog.current?.contains(document.activeElement))) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !dialog.current?.contains(document.activeElement))) {
          event.preventDefault(); first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus();
    };
  }, [onClose]);

  const isImage = asset.type === "image" || asset.type === "screenshot";
  const isPlaceholder = asset.tags.includes(PLACEHOLDER_TAG);

  return (
    <div
      ref={dialog}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`预览:${asset.title}`}
      data-testid="asset-preview-modal"
      // 点遮罩关闭(常见预期);弹层本体阻止冒泡,免得点图片也关掉
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[88vh] max-w-[92vw] overflow-auto rounded-lg bg-background p-3 shadow-xl"
      >
        <div className="mb-2 flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{asset.title}</span>
          {isImage && !isPlaceholder && asset.filePath && !/^[a-z][a-z0-9+.-]*:\/\//i.test(asset.filePath) && (
            <Button variant="outline" className="shrink-0" disabled={busy} onClick={() => void download()}>
              <Download aria-hidden="true" />{busy ? "正在保存…" : "下载原图"}
            </Button>
          )}
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭预览">
            <X />
          </Button>
        </div>
        {message && <p role="status" className="mb-2 text-sm text-muted-foreground">{message}</p>}
        {error && <p role="alert" className="mb-2 max-w-lg text-sm text-destructive">{error}</p>}

        {isPlaceholder ? (
          <p className="max-w-md rounded border border-dashed border-border p-4 text-xs text-muted-foreground">
            这条是占位产物(生成时还没接上真实模型 / 没配 Key),没有可看的内容 —— 文件与记录都已写入。
          </p>
        ) : !asset.filePath ? (
          <p className="text-xs text-muted-foreground">这条素材没有本地文件</p>
        ) : isImage ? (
          <img
            src={fileUrl(asset.filePath)}
            alt={asset.title}
            data-testid="asset-preview-image"
            className="max-h-[75vh] max-w-full rounded"
          />
        ) : (
          <div className="max-w-md break-all text-[11px] text-muted-foreground">{asset.filePath}</div>
        )}
      </div>
    </div>
  );
}
