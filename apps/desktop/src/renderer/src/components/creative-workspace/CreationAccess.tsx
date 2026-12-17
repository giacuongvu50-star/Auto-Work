import { useEffect, useState } from "react";
import { Settings2 } from "lucide-react";

type Access = Awaited<ReturnType<typeof window.gravity.settings.creationAccess>>;

export function useCreationAccess(active: boolean) {
  const [access, setAccess] = useState<Access | null | undefined>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    const refresh = async () => {
      try {
        const next = await window.gravity.settings.creationAccess();
        if (live) setAccess(next);
      } catch {
        if (live) setAccess(null);
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => { live = false; window.removeEventListener("focus", refresh); };
  }, [active]);
  return access;
}

export default function CreationAccess({ access, view, onSettings }: {
  access: Access | null | undefined;
  view: "copy" | "image" | "video";
  onSettings?: () => void;
}) {
  if (access === undefined) return null;
  const notes: string[] = [];
  if (!access) notes.push("未能读取模型配置，请在设置中确认。");
  else {
    if (access.text === "mock") notes.push("可以先保存想法。AI 理解想法、生成文案或脚本需要配置 DeepSeek 或登录托管平台。");
    if (view === "image") {
      if (!access.minimax) notes.push("生图需要 MiniMax。请配置 API Key 或登录托管平台，当前仅可预览占位图。");
    }
    if (view === "video" && !access.minimax) notes.push("MiniMax 视频尚未配置，生成真实视频前请检查媒体服务。");
  }
  if (!notes.length) return null;
  return <aside className="creation-access">
    <p role="status">{notes.join(" ")}</p>
    {onSettings && <button type="button" onClick={onSettings}><Settings2 size={15}/>模型设置</button>}
  </aside>;
}
