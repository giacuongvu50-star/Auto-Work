import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type HostStatus = Awaited<ReturnType<typeof window.gravity.collection.hostStatus>>;

/**
 * 浏览器通信宿主(Native Messaging)的安装状态与一键注册。**只在 Windows 上出现。**
 *
 * 为什么需要这一块:插件要和 Gravity 说话,浏览器得先在注册表里认识「宿主」这个东西,
 * 而宿主的白名单里**必须写死扩展 ID** —— ID 在「加载已解压的扩展」时每台机器都不同,
 * 安装包预置不了。在这之前 Windows 用户只能自己开 PowerShell 跑 `register.ps1`
 * (还要有 .NET 的 csc.exe),而不跑的后果是插件永远连不上,界面却只说「插件待唤起」。
 *
 * macOS 不渲染:那边的宿主要用 Xcode 命令行工具编,仍走 `register-macos.sh`
 * (见 `docs/collection/macos.md`)。主进程返回 `supported: false`,这里整块不显示。
 */
export default function NativeHostPanel({ onChanged }: { onChanged?: () => void }) {
  const [status, setStatus] = useState<HostStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [manualIds, setManualIds] = useState("");
  /** 只有真的撞上「指向别处的注册」之后才出现这个勾 —— 覆盖别人的注册必须是明确选择 */
  const [conflict, setConflict] = useState(false);
  const [force, setForce] = useState(false);

  const load = useCallback(async () => {
    try {
      // 绕一层 Promise:桥没接上时访问 window.gravity.* 会**同步**抛,
      // 那样 catch 接不到、整个数据中心跟着崩(与 CollectionPanel 里同一处理)
      const next = await Promise.resolve().then(() => window.gravity.collection.hostStatus());
      setStatus(next);
    } catch {
      setStatus(null);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!status?.supported) return null;

  const ids = manualIds.split(/[\s,，、]+/).map((id) => id.trim().toLowerCase()).filter(Boolean);
  const discovered = status.browsers.flatMap((b) => b.extensionIds);
  const registered = status.browsers.filter((b) => b.registered);
  const reason = !status.hostReady
    ? "安装包里没找到通信宿主文件,请重新安装 Gravity(开发期先运行 apps/native-host/build.ps1)"
    : busy ? "正在处理,请稍候"
    : !discovered.length && !ids.length ? "没探测到 Gravity 插件;请先在浏览器里安装插件,或在下方手填扩展 ID"
    : "";

  async function act(run: () => Promise<unknown>, okMessage: (result: unknown) => string) {
    setBusy(true); setError(""); setDone("");
    try {
      const result = await run();
      setDone(okMessage(result));
      setConflict(false); setForce(false);
      await load();
      onChanged?.();
    } catch (e) {
      const message = e instanceof Error ? e.message : "操作失败";
      setError(message);
      // 冲突是唯一一种「用户确认一下就能继续」的失败,单独把开关亮出来
      if (message.includes("覆盖现有注册")) setConflict(true);
    } finally { setBusy(false); }
  }

  return <section className="rounded border border-border p-3 space-y-2" data-testid="native-host-panel">
    <h3 className="text-sm font-semibold">浏览器连接(Windows)</h3>
    <p className="text-xs text-muted-foreground">
      让 Chrome / Edge 认识 Gravity 的通信宿主。装好插件后点一次即可;换了插件(重新加载已解压的扩展会换 ID)要再点一次。
    </p>
    <ul className="text-xs space-y-1">
      {status.browsers.map((browser) => <li key={browser.browser}>
        <span className="font-medium">{browser.label}</span>:{
          !browser.installed ? "未安装(或从未启动过)"
            : browser.registered ? `已连接 · 插件 ${browser.extensionIds.length || status.allowedIds.length} 个`
            : browser.registeredPath ? `已注册到其他位置(${browser.registeredPath})`
            : browser.extensionIds.length ? `已装插件,尚未连接` : "已安装,未找到 Gravity 插件"
        }
      </li>)}
    </ul>
    <div className="flex flex-wrap items-center gap-2">
      <Button title={reason} disabled={Boolean(reason)} onClick={() => void act(
        () => window.gravity.collection.registerHost({ ids, force }),
        (result) => `已连接 ${(result as { browsers: string[] }).browsers.join(" / ")};白名单里有 ${(result as { ids: string[] }).ids.length} 个插件`,
      )}>{registered.length ? "重新连接浏览器" : "连接浏览器"}</Button>
      {registered.length > 0 && <Button variant="outline" disabled={busy} onClick={() => void act(
        () => window.gravity.collection.unregisterHost(),
        () => "已移除本机的宿主注册(只移除指向 Gravity 的那一条)",
      )}>移除连接</Button>}
      {conflict && <label className="text-xs flex items-center gap-1">
        <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />覆盖现有注册
      </label>}
    </div>
    {reason && <p role="status" className="text-xs text-amber-700">暂不能连接:{reason}</p>}
    <details>
      <summary className="cursor-pointer text-xs">手填扩展 ID(探测不到插件时)</summary>
      <input
        aria-label="扩展 ID"
        className="mt-2 w-full border rounded p-2 text-xs bg-background"
        placeholder="在 chrome://extensions 上复制 Gravity 插件的 ID(32 位字母),多个用空格分隔"
        value={manualIds}
        onChange={(e) => setManualIds(e.target.value)}
        disabled={busy}
      />
      <p className="mt-1 text-xs text-muted-foreground">宿主文件:{status.hostPath}</p>
    </details>
    {done && <p role="status" className="text-xs text-green-700">{done}</p>}
    {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
  </section>;
}
