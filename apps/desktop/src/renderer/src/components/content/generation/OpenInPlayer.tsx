import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * 视频素材的预览入口:**用系统播放器打开**。
 *
 * 为什么不内嵌 `<video>`:Electron 内置的 Chromium **不含 H.264 专利编解码器**,
 * 而平台返回的成片就是 H.264 mp4 —— 内嵌播放会直接 `onError`,摆出来就是个黑框。
 * `shell.openPath` 拉起系统播放器是唯一真能看到画面的路径(主进程只放行素材目录内的路径)。
 *
 * 之所以做成独立组件:图片创作面板与素材库都要用,**两处各写一遍开文件 + 报错的逻辑**
 * 迟早会有一处忘了处理失败。
 */
export default function OpenInPlayer({ filePath, label = "用系统播放器打开" }: { filePath: string; label?: string }) {
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  async function open() {
    setOpening(true);
    setError(null);
    try {
      const res = await window.gravity.app.openPath(filePath);
      if (!res.ok) setError(res.error ?? "打开失败");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="space-y-1.5">
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void open()}
        disabled={opening}
        data-testid="open-in-player"
      >
        <ExternalLink className="mr-1 size-3.5" />
        {opening ? "正在打开…" : label}
      </Button>
      <p className="text-[11px] text-muted-foreground">
        用系统播放器查看完整视频。
      </p>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
