import { useEffect, useRef, useState } from "react";
import { confirmDialog } from "@/lib/uiDialog";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { wizardStepFor, type ConnectionReadiness } from "./readiness";

function cleanError(error: unknown): string {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")
    : "操作失败，请重试";
}

function isMac(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac/i.test(navigator.platform || navigator.userAgent);
}

/**
 * 浏览器连接向导(docs/51 Phase A)。
 *
 * 每次只展开当前一步；安装插件、连接浏览器、填写配对码都复用现有能力，
 * 不静默安装、不替用户登录平台。连接成功后由父级 readiness 决定是否结束。
 */
export default function ConnectionWizard({ open, readiness, onClose, onRefresh }: {
  open: boolean;
  readiness: ConnectionReadiness;
  onClose: () => void;
  onRefresh: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const checking = useRef(false);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [manualIds, setManualIds] = useState("");
  const [force, setForce] = useState(false);
  const [showForce, setShowForce] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError("");
    setNotice("");
    setForce(false);
    setShowForce(false);
    setCopied(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !checking.current) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // 用户从浏览器返回后只检查连接，不触发生成或发布。
  useEffect(() => {
    if (!open) return;
    const refresh = () => { if (!document.hidden && !checking.current) void check(); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [open]);

  if (!open) return null;

  const step = wizardStepFor(readiness);
  const host = readiness.browser.host;
  const pairCode = readiness.browser.pairCode;
  const mac = isMac();
  const activeIndex = step === "install-extension" ? 0 : step === "connect-host" ? 1 : step === "pair" ? 2 : 3;
  const labels = ["安装插件", "连接浏览器", "填写配对码"];

  async function check() {
    setNotice("");
    if (checking.current) return;
    checking.current = true;
    setBusy(true);
    setError("");
    try {
      await refreshRef.current();
      setNotice("已重新检查连接。");
    } catch (reason) {
      setError(cleanError(reason));
    } finally {
      checking.current = false;
      setBusy(false);
    }
  }

  async function copyPairCode() {
    if (!pairCode) return;
    try {
      await navigator.clipboard.writeText(pairCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("复制失败，请手动选中下面的配对码。");
    }
  }

  async function forgetPairing() {
    if (!(await confirmDialog("忘记这台浏览器后，需要在插件里重新填写新的配对码。确定继续吗？"))) return;
    if (checking.current) return;
    checking.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const collection = (window as unknown as { gravity?: { collection?: { forgetPairing?: () => Promise<unknown> } } }).gravity?.collection;
      if (typeof collection?.forgetPairing !== "function") throw new Error("当前版本不支持忘记浏览器，请重启 Gravity 后再试。");
      await collection.forgetPairing();
      await refreshRef.current();
      setNotice("已忘记这台浏览器。请用新的配对码在插件里重新连接。");
    } catch (reason) {
      setError(cleanError(reason));
    } finally {
      checking.current = false;
      setBusy(false);
    }
  }

  async function connectHost() {
    if (checking.current) return;
    checking.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const collection = (window as unknown as { gravity?: { collection?: { registerHost?: (options: { ids?: string[]; force?: boolean }) => Promise<unknown> } } }).gravity?.collection;
      if (typeof collection?.registerHost !== "function") {
        throw new Error("当前版本不支持一键连接，请按下面的说明手动连接。");
      }
      const ids = manualIds.split(/[\s,，、]+/).map((id) => id.trim().toLowerCase()).filter(Boolean);
      await collection.registerHost({ ...(ids.length ? { ids } : {}), force });
      setNotice("连接程序已准备好。请打开浏览器里的 Gravity 插件；是否连通以下方检测步骤为准。");
      setForce(false);
      setShowForce(false);
      await refreshRef.current();
    } catch (reason) {
      const message = cleanError(reason);
      if (message.includes("覆盖现有注册")) setShowForce(true);
      setError(message);
    } finally {
      checking.current = false;
      setBusy(false);
    }
  }

  const primary = (() => {
    if (step === "done") return { label: "完成并返回", run: onClose };
    if (step === "update-extension") return { label: "重新检测", run: () => void check() };
    if (step === "install-extension") {
      return manualIds.trim()
        ? { label: "用这个插件 ID 连接浏览器", run: () => void connectHost() }
        : { label: "我已安装，重新检测", run: () => void check() };
    }
    if (step === "pair") return { label: "我已填写，重新检测", run: () => void check() };
    if (!host) return { label: "重新检测", run: () => void check() };
    if (!host.supported) return { label: "我已连接，重新检测", run: () => void check() };
    if (!host.hostReady) return { label: "重新检测", run: () => void check() };
    return { label: host.registered ? "重新连接浏览器" : "连接浏览器", run: () => void connectHost() };
  })();

  return <div
    className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    role="presentation"
    onMouseDown={(event) => { if (event.target === event.currentTarget && !checking.current) onClose(); }}
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="connection-wizard-title"
      data-testid="connection-wizard"
      className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-background p-4 shadow-xl"
    >
      <div>
        <h2 id="connection-wizard-title" className="text-base font-semibold">连接浏览器</h2>
        <p className="mt-1 text-xs text-muted-foreground">完成后返回当前作品继续；检查连接不会提交发布，也不会替你登录平台账号。</p>
      </div>

      <ol className="mt-3 flex flex-wrap items-center gap-2" aria-label="连接步骤">
        {labels.map((label, index) => <li key={label} className="flex items-center gap-1.5">
          <span className={cn(
            "flex size-5 items-center justify-center rounded-full text-xs",
            index < activeIndex ? "bg-emerald-600 text-white"
              : index === activeIndex ? "bg-primary text-white"
                : "border border-muted-foreground/40 text-muted-foreground",
          )} aria-hidden="true">{index < activeIndex ? <Check size={12} /> : index + 1}</span>
          <span className={cn("text-xs", index === activeIndex ? "font-medium" : "text-muted-foreground")}>{label}</span>
          {index < labels.length - 1 && <span className="mx-0.5 text-muted-foreground" aria-hidden="true">›</span>}
        </li>)}
      </ol>

      <div className="mt-4 space-y-2 text-sm">
        {step === "install-extension" && <>
          <p>在 Chrome 或 Edge 的扩展管理页安装 Gravity 插件。</p>
          <p className="text-xs text-muted-foreground">安装后回到这里点“重新检测”，再连接浏览器。</p>
          <details className="text-xs">
            <summary className="cursor-pointer">没有商店版本？</summary>
            <p className="mt-1 text-muted-foreground">打开扩展管理页，开启开发者模式，选择“加载已解压的扩展程序”，选中 Gravity 提供的插件目录。重新加载扩展会换 ID，需要再连接一次浏览器。</p>
            <input
              aria-label="浏览器扩展 ID"
              className="mt-2 w-full rounded border border-border bg-background p-2 text-xs"
              placeholder="探测不到插件时，在这里填扩展管理页显示的 32 位 ID"
              value={manualIds}
              onChange={(event) => setManualIds(event.target.value)}
              disabled={busy}
            />
          </details>
        </>}

        {step === "connect-host" && <>
          {!host && <p>正在检查浏览器连接。如果一直停在这里，请重启 Gravity 后再试。</p>}
          {host && !host.supported && (mac ? <>
            <p>这台 Mac 需要先注册浏览器连接。完成下面三步后，点“我已连接，重新检测”。</p>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
              <li>安装 Gravity 浏览器插件，并记下扩展管理页显示的扩展 ID。</li>
              <li>在 Gravity 所在目录运行下面的注册命令（首次需要 Xcode 命令行工具）。</li>
              <li>打开浏览器里的 Gravity 插件，填写下方配对码。</li>
            </ol>
            <code className="block select-all whitespace-pre-wrap rounded bg-muted p-2 text-xs">bash apps/native-host/build-macos.sh{"\n"}bash apps/native-host/register-macos.sh --chrome-extension-id 扩展ID</code>
            <p className="text-xs text-muted-foreground">同时使用 Edge 时把参数换成 <code>--edge-extension-id</code>。如果不是源码目录安装，请参考帮助中的 macOS 浏览器连接说明。</p>
          </> : <>
            <p>当前系统的浏览器连接需要手动注册。请参考帮助中的“浏览器连接”说明，完成后回到这里重新检测。</p>
          </>)}
          {host?.supported && !host.hostReady && <p>Gravity 缺少浏览器连接程序，请重新安装 Gravity 后再试。</p>}
          {host?.supported && host.hostReady && <>
            <p>让 Chrome / Edge 认识 Gravity。浏览器里已经装好插件时，点一次即可。</p>
            <p className="text-xs text-muted-foreground">浏览器没打开也可以点；连接后下一步填写配对码。</p>
            <details className="text-xs">
              <summary className="cursor-pointer">没探测到插件？手填扩展 ID</summary>
              <input
                aria-label="浏览器扩展 ID"
                className="mt-2 w-full rounded border border-border bg-background p-2 text-xs"
                placeholder="在扩展管理页复制 Gravity 插件的 32 位 ID，多个用空格分隔"
                value={manualIds}
                onChange={(event) => setManualIds(event.target.value)}
                disabled={busy}
              />
            </details>
            {host.browsers.length > 0 && <details className="text-xs">
              <summary className="cursor-pointer">浏览器检测结果</summary>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {host.browsers.map((browser) => <li key={browser.browser}>
                  {browser.label}：{browser.registered ? "已连接"
                    : browser.extensionIds.length ? "已装插件，尚未连接"
                      : browser.installed ? "已安装，未找到插件" : "未检测到"}
                </li>)}
              </ul>
            </details>}
            {showForce && <label className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={force} onChange={(event) => setForce(event.target.checked)} />覆盖现有的浏览器注册
            </label>}
          </>}
          {host && !host.supported && pairCode && <div className="rounded border border-border p-2">
            <div className="text-xs font-medium">配对码</div>
            <code className="mt-1 block select-all break-all text-xs">{pairCode}</code>
            <Button className="mt-1" size="sm" variant="outline" onClick={() => void copyPairCode()}>
              <Copy size={13} />{copied ? "已复制" : "复制配对码"}
            </Button>
          </div>}
        </>}

        {step === "pair" && <>
          <p>打开浏览器里的 Gravity 插件，填写下面的配对码，再点连接。</p>
          {pairCode
            ? <div className="rounded border border-border p-2">
                <code className="block select-all break-all text-xs">{pairCode}</code>
                <Button className="mt-1" size="sm" variant="outline" onClick={() => void copyPairCode()}>
                  <Copy size={13} />{copied ? "已复制" : "复制配对码"}
                </Button>
              </div>
            : <p className="text-xs text-amber-700">暂时没有读到配对码，请关闭向导后重新打开。</p>}
          {readiness.browser.pairingPersistent
            ? <p className="text-xs text-muted-foreground">填写一次后，这台浏览器会被记住；下次打开会自动恢复，通常只需要填这一次。</p>
            : <p className="text-xs text-amber-700">系统安全存储不可用，这次配对只在本次运行有效；重启后可能需要重新填写。</p>}
          {readiness.browser.pairingPersistent && <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">连接设置</summary>
            <Button className="mt-1" size="sm" variant="outline" disabled={busy} onClick={() => void forgetPairing()}>忘记这台浏览器</Button>
          </details>}
        </>}

        {step === "update-extension" && <>
          <p>浏览器已经连上，但插件版本还不支持发布。</p>
          <p className="text-xs text-muted-foreground">请在扩展管理页更新 Gravity 插件，刷新网页后再点“重新检测”。</p>
        </>}

        {step === "done" && <>
          <p>浏览器已连接。{readiness.mode === "publish" ? "可以回去准备发布。" : "可以回去读取数据。"}</p>
          {readiness.browser.pairingPersistent
            ? <p className="text-xs text-muted-foreground">这台浏览器已记住，下次打开会自动连接。</p>
            : <p className="text-xs text-amber-700">系统安全存储不可用，这次连接只在本次运行有效。</p>}
          {readiness.browser.pairingPersistent && <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">连接设置</summary>
            <Button className="mt-1" size="sm" variant="outline" disabled={busy} onClick={() => void forgetPairing()}>忘记这台浏览器</Button>
          </details>}
        </>}

        {notice && <p role="status" className="text-xs text-emerald-700">{notice}</p>}
        {error && <div role="alert" className="break-words text-xs text-red-600"><p>{error}</p><p>当前填写内容已保留。检查浏览器中的 Gravity 插件后，可重新检测连接。</p></div>}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2">
        <Button size="sm" variant="ghost" onClick={onClose} disabled={busy}>{step === "done" ? "稍后再说" : "关闭"}</Button>
        <Button size="sm" onClick={primary.run} disabled={busy}>{busy ? "请稍候…" : primary.label}</Button>
      </div>
    </div>
  </div>;
}
