import { TEXT_MODEL_LABEL } from "@gravity/core";
import type { Profile } from "@gravity/core";
import ThemeToggle from "@/components/layout/ThemeToggle";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, FolderOpen, HardDrive, KeyRound, Loader2, LogOut, RefreshCw, Server, Sparkles, Trash2, XCircle, ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import FeedbackCard from "@/components/FeedbackCard";
import LocalServicePanel from "@/components/LocalServicePanel";
import PrivacyControls from "@/components/PrivacyControls";
import PersonalAvatar from "@/components/PersonalAvatar";

interface KeyStatusView {
  configured: boolean;
  encrypted: boolean;
  envFallback: boolean;
  accessError?: string;
}

/**
 * safeStorage 不可用时的平台化处置建议 —— 三个平台原因完全不同,给错等于没给。
 * 原先无论什么平台都只写 Linux 的 libsecret,在 macOS 上照着装是白费功夫(2026-09-17 实机踩到)。
 */
function safeStorageHint(): ReactNode {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (ua.includes("Mac")) {
    return (
      <>
        macOS：请确认“登录”钥匙串已解锁，并允许当前 Gravity 访问其凭据。更换应用签名或重置钥匙串后，可能需要重新授权或填写密钥。
      </>
    );
  }
  if (ua.includes("Win")) {
    return <>Windows：密钥由当前系统用户的 DPAPI 加密。请使用原 Windows 用户登录后重试；从另一台电脑或用户目录复制的密文可能需要重新填写密钥。</>;
  }
  return (
    <>
      Linux 桌面:安装 <code className="font-mono">libsecret-1-0</code> 并重启 GNOME Keyring
      (无桌面环境 / headless 容器常见此问题)。
    </>
  );
}

type SettingsProps = {
  /** 登出成功后回欢迎页(由 App 切换 surface) */
  onSignOut: () => void;
  onOpenWorkspace?: () => void;
  workspaceProfile?: Profile | null;
  initialSection?: "services" | "models";
  onServiceChanged?: () => void;
};

export default function Settings({ onSignOut, initialSection, onOpenWorkspace, workspaceProfile, onServiceChanged }: SettingsProps) {
  const workspace = { profile: workspaceProfile };
  const [section, setSection] = useState(initialSection ?? "account");
  useEffect(()=>{if(initialSection)setSection(initialSection);},[initialSection]);
  const [status, setStatus] = useState<KeyStatusView | null>(null);
  // 评审 #4:启动 safeStorage 状态(可用 / 强制要求),不可用时显示警告条
  const [media, setMedia] = useState("检测中…");
  const [closeMode, setCloseMode] = useState("");
  const [safeStorage, setSafeStorage] = useState<{ available: boolean; required: boolean } | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  // MiniMax 国内站共享密钥：图片、H3/海螺视频及配音，与 DeepSeek 分开存储。
  const [mmStatus, setMmStatus] = useState<KeyStatusView | null>(null);
  const [mmKeyInput, setMmKeyInput] = useState("");
  const [mmBusy, setMmBusy] = useState(false);
  const [mmTesting, setMmTesting] = useState(false);
  const [mmMessage, setMmMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [appInfo, setAppInfo] = useState<{ version: string; platform: string } | null>(null);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [apiUrl, setApiUrl] = useState<{ stored: string | null; effective: string | null } | null>(null);
  const [apiUrlInput, setApiUrlInput] = useState("");
  const [apiMessage, setApiMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [storageStats, setStorageStats] = useState<{ dataDir: string; assetsBytes: number; canvasBytes: number; cacheBytes: number } | null>(null);
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageMsg, setStorageMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] = useState<{
    status: "dev" | "available" | "latest" | "error";
    message: string;
    latestVersion?: string;
  } | null>(null);

  function formatPlatformLabel(platform: string): string {
    if (platform === "darwin") return "macOS";
    if (platform === "win32") return "Windows";
    if (platform === "linux") return "Linux";
    return platform;
  }

  async function handleCheckForUpdates() {
    if (checkingUpdate || installingUpdate) return;
    const fn = window.gravity.autoUpdate?.check;
    if (!fn) {
      setUpdateCheckResult({
        status: "error",
        message: "当前环境暂不支持在线检查更新。",
      });
      return;
    }
    setCheckingUpdate(true);
    setUpdateCheckResult(null);
    try {
      const res = await fn();
      setUpdateCheckResult({
        status: res.status,
        message: res.message,
        latestVersion: res.latestVersion,
      });
    } catch (err) {
      setUpdateCheckResult({
        status: "error",
        message: err instanceof Error ? err.message : "检查更新失败，请稍后重试。",
      });
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function handleDownloadAndInstallUpdate() {
    if (installingUpdate) return;
    const fn = window.gravity.autoUpdate?.downloadAndInstall;
    if (!fn) return;
    setInstallingUpdate(true);
    try {
      const res = await fn();
      if (!res.ok && res.error) {
        setUpdateCheckResult({
          status: "error",
          message: res.error,
        });
      }
    } catch (err) {
      setUpdateCheckResult({
        status: "error",
        message: err instanceof Error ? err.message : "下载更新失败，请稍后重试。",
      });
    } finally {
      setInstallingUpdate(false);
    }
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  async function refreshStorageStats() {
    const fn = window.gravity.settings.storageStats;
    if (!fn) return;
    setStorageBusy(true);
    try {
      setStorageStats(await fn());
    } finally {
      setStorageBusy(false);
    }
  }

  async function clearTempCache() {
    const fn = window.gravity.settings.clearCache;
    if (!fn || storageBusy) return;
    setStorageBusy(true);
    setStorageMsg(null);
    try {
      const res = await fn();
      setStorageMsg(
        res.freedBytes > 0
          ? `已清理临时缓存，释放 ${formatBytes(res.freedBytes)}`
          : "当前没有可清理的临时缓存",
      );
      if (window.gravity.settings.storageStats) {
        setStorageStats(await window.gravity.settings.storageStats());
      }
    } catch (err) {
      setStorageMsg(err instanceof Error ? err.message : "清理缓存失败");
    } finally {
      setStorageBusy(false);
    }
  }

  useEffect(() => {
    void window.gravity.settings.keyStatus().then(setStatus);
    void window.gravity.settings.minimaxKeyStatus().then(setMmStatus);
    void window.gravity.settings.localMedia?.().then(setMedia).catch(() => setMedia("检测失败"));
    void window.gravity.settings.closeMode?.().then(setCloseMode).catch(() => setCloseMode(""));
    void window.gravity.settings.safeStorageStatus().then(setSafeStorage);
    void window.gravity.app.info().then(setAppInfo);
    void window.gravity.auth.session().then((s) => setSessionEmail(s.email));
    void window.gravity.settings.apiUrl().then((v) => {
      setApiUrl(v);
      setApiUrlInput(v.stored ?? "");
    });
    void window.gravity.settings.storageStats?.().then(setStorageStats).catch(() => {});
  }, []);

  async function retryStoredKey(provider: "deepseek" | "minimax") {
    const setPending = provider === "deepseek" ? setBusy : setMmBusy;
    const setResult = provider === "deepseek" ? setStatus : setMmStatus;
    if (provider === "deepseek" ? busy : mmBusy) return;
    setPending(true);
    try { setResult(await window.gravity.settings.retryKeyAccess(provider)); }
    catch { setResult(previous => previous ? {...previous, accessError: "读取未完成，请稍后重试。原加密记录仍保留。"} : previous); }
    finally { setPending(false); }
  }

  async function saveApiUrl() {
    const trimmed = apiUrlInput.trim();
    if (trimmed && !/^https?:\/\//i.test(trimmed)) {
      setApiMessage({ ok: false, text: "云端地址须以 http:// 或 https:// 开头" });
      return;
    }
    setBusy(true);
    setApiMessage(null);
    try {
      const v = await window.gravity.settings.setApiUrl(trimmed);
      setApiUrl(v);
      setApiUrlInput(v.stored ?? "");
      setApiMessage({ ok: true, text: "云端地址已保存，请重启应用并登录对应的云端账号" });
    } catch (err) {
      setApiMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await window.gravity.auth.signOut();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      // 不论服务端 logout 成功或失败,本地 token 都已清(IPC handler 内部完成),
      // 必跳回 welcome 屏;finally 同时清 busy,避免卡 true 导致 Signup input 永远 disabled
      setBusy(false);
      onSignOut();
    }
  }

  async function save() {
    if (!keyInput.trim()) return;
    setBusy(true);
    setMessage(null);
    try {
      const s = await window.gravity.settings.setKey(keyInput);
      setStatus(s);
      onServiceChanged?.();
      setKeyInput("");
      setMessage({ ok: true, text: "已保存(加密存储在本机)" });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    if (busy) return;
    setBusy(true);
    setTesting(true);
    setMessage(null);
    try {
      const r = await window.gravity.settings.testKey();
      setMessage({ ok: r.ok, text: r.message });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally { setBusy(false); setTesting(false); }
  }

  async function clear() {
    setBusy(true);
    const s = await window.gravity.settings.clearKey();
    setStatus(s);
    setMessage({ ok: true, text: "已清除本机保存的 Key" });
    setBusy(false);
  }

  async function saveMiniMax() {
    if (!mmKeyInput.trim()) return;
    setMmBusy(true);
    setMmMessage(null);
    try {
      const s = await window.gravity.settings.minimaxSetKey(mmKeyInput);
      setMmStatus(s);
      onServiceChanged?.();
      setMmKeyInput("");
      setMmMessage({ ok: true, text: "已保存(加密存储在本机)，可点下方「测试 MiniMax 连接」验证国内站鉴权" });
    } catch (err) {
      setMmMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setMmBusy(false);
    }
  }

  async function testMiniMax() {
    if (mmBusy) return;
    setMmBusy(true);
    setMmTesting(true);
    setMmMessage(null);
    try {
      const r = await window.gravity.settings.minimaxTestKey();
      setMmMessage({ ok: r.ok, text: r.message });
    } catch (err) {
      setMmMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setMmBusy(false);
      setMmTesting(false);
    }
  }

  async function clearMiniMax() {
    setMmBusy(true);
    const s = await window.gravity.settings.minimaxClearKey();
    setMmStatus(s);
    onServiceChanged?.();
    setMmMessage({ ok: true, text: "已清除本机保存的 Key" });
    setMmBusy(false);
  }

  const contentPane = useRef<HTMLDivElement>(null);
  useEffect(() => { if (contentPane.current) contentPane.current.scrollTop = 0; }, [section]);

  return (
    <div className="gravity-content-page gravity-settings-page gravity-settings-redesign space-y-5">
      <div className="gravity-page-hero"><div><h1>让工作空间，适合你的习惯</h1><p>管理工作空间、连接服务与应用偏好。</p></div></div>

      {/* 当前生效服务状态总览卡：清晰区分平台托管（管理员 Key）/ 本地 BYOK / Mock 模式 */}
      {(() => {
        const isPlatform = Boolean(apiUrl?.effective && sessionEmail);
        const llmReady = isPlatform || Boolean(status?.configured);
        const mediaReady = isPlatform || Boolean(mmStatus?.configured);
        const modeLabel = isPlatform
          ? "平台托管模式（管理员密钥已接管）"
          : llmReady || mediaReady
            ? "本机自备密钥模式（BYOK）"
            : "演示模式（未配置真实模型）";
        return (
          <Card className="border-primary/25 bg-card/85 backdrop-blur-md" aria-label="当前生效服务状态">
            <CardContent className="flex flex-col gap-3.5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex h-2.5 w-2.5 rounded-full ${
                      llmReady && mediaReady
                        ? "bg-emerald-500"
                        : llmReady || mediaReady
                          ? "bg-amber-500"
                          : "bg-slate-400"
                    }`}
                  />
                  <span className="text-sm font-semibold">{modeLabel}</span>
                  {isPlatform && apiUrl?.effective && (
                    <Badge variant="secondary" className="font-mono text-[11px]">
                      {apiUrl.effective}
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 ${
                      llmReady
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
                        : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-200"
                    }`}
                  >
                    {llmReady ? <CheckCircle2 className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
                    文本大模型（DeepSeek）：{isPlatform ? "平台代理就绪" : status?.configured ? "本机密钥就绪" : "Mock 演示"}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 ${
                      mediaReady
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200"
                        : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-200"
                    }`}
                  >
                    {mediaReady ? <CheckCircle2 className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
                    生图 / 视频 / 配音（MiniMax）：{isPlatform ? "平台代理就绪" : mmStatus?.configured ? "本机密钥就绪" : "未配置（演示占位）"}
                  </span>

                  <span role="status" className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs">
                    {media === "就绪" && <CheckCircle2 className="size-3.5" />}
                    本地剪辑（FFmpeg + Sharp）：{media}
                  </span>
                </div>

                {message && (
                  <p className={`text-xs ${message.ok ? "text-emerald-600 dark:text-emerald-300" : "text-destructive"}`}>
                    自检结果：{message.text}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void test()}>
                  {testing ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
                  {testing ? "检测中…" : "检测直连模型（少量计费）"}
                </Button>
                {(!llmReady || !mediaReady) && section !== "models" && (
                  <Button size="sm" onClick={() => setSection("models")}>
                    配置密钥 <ArrowRight className="size-3.5" />
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })()}

      {/* 评审 #4:safeStorage 不可用警告(主进程已 assertSafeStorageOrQuit,
          在 GRAVITY_REQUIRE_SAFE_STORAGE=1 时根本无法启动;此处 UI 警告仅作提醒,
          不阻塞用户使用 —— mock / dev 场景会看到) */}
      {safeStorage && !safeStorage.available && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/35 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="font-medium">凭据存储不可用</div>
            <p className="mt-0.5 text-xs leading-5 text-amber-800/90">
              当前 BYOK Key 以<strong>明文 base64</strong> 存储在本机(能用,但不像加密存储那样安全,
              别在共享电脑上填写)。生产环境(<code className="font-mono">GRAVITY_REQUIRE_SAFE_STORAGE=1</code>)会拒绝启动。
              <br />
              {/* 按平台给可执行的建议。原先无论什么平台都只讲 Linux 的 libsecret,
                  在 macOS 上照着装是白费功夫 —— 2026-09-17 实机踩到。 */}
              {safeStorageHint()}
            </p>
          </div>
        </div>
      )}

      <nav className="gravity-settings-tabs" aria-label="设置分类">{[{id:"account",title:"个人资料"},{id:"workspace",title:"工作空间"},{id:"appearance",title:"外观偏好"},{id:"services",title:"本机与数据"},{id:"models",title:"模型服务"},{id:"help",title:"反馈与版本"}].map(item => <button type="button" key={item.id} aria-current={section === item.id ? "page" : undefined} onClick={() => setSection(item.id)}>{item.title}</button>)}</nav>
      <div className="gravity-system-columns">
        <div ref={contentPane} className="gravity-preferences-content">
      <section hidden={section !== "account"} className="gravity-section-stack"><Card><CardHeader><CardTitle>个人资料</CardTitle></CardHeader><CardContent className="gravity-settings-form"><PersonalAvatar/><div className="gravity-settings-form-row"><div><strong>电子邮箱</strong></div><span>{sessionEmail || "尚未读取"}</span></div><div className="gravity-settings-form-row"><div><strong>当前工作空间</strong><small>在此空间中组织内容与创作计划</small></div><span>{workspace?.profile?.name?.trim() || "尚未建档"}</span></div><div className="gravity-settings-form-row"><div><strong>登录状态</strong><small>退出后可使用其他账号登录</small></div><Button variant="outline" onClick={() => void signOut()} disabled={busy}>{busy && !testing ? <Loader2 className="animate-spin"/> : <LogOut/>}退出登录</Button></div></CardContent></Card>{section === "account" && <PrivacyControls/>}</section>
      <section hidden={section !== "workspace"} className="gravity-section-stack"><Card><CardHeader><CardTitle>工作空间</CardTitle></CardHeader><CardContent className="gravity-settings-form"><div className="gravity-settings-form-row"><strong>空间名称</strong><span>{workspace?.profile?.name || "尚未选择"}</span></div><div className="gravity-settings-form-row"><strong>创作方向</strong><span>{workspace?.profile?.kind === 'personal' ? workspace.profile.interests || '尚未填写' : workspace?.profile?.kind === 'product' ? workspace.profile.problem || '尚未填写' : '尚未填写'}</span></div><div className="gravity-settings-form-row"><strong>空间类型</strong><span>{workspace?.profile?.kind === 'personal' ? '个人创作' : workspace?.profile ? '产品推广' : '尚未选择'}</span></div>{onOpenWorkspace && <div className="gravity-settings-form-row"><div><strong>完善创作档案</strong><small>在工作台中编辑定位、目标与可用资源</small></div><Button variant="outline" onClick={onOpenWorkspace}>编辑档案 <ArrowRight size={17}/></Button></div>}</CardContent></Card></section>
      <section hidden={section !== "appearance"} className="gravity-section-stack"><Card><CardHeader><CardTitle>外观偏好</CardTitle></CardHeader><CardContent className="gravity-settings-form"><div className="gravity-settings-form-row"><div><strong>界面主题</strong><small>选择适合当前环境的外观，自动保存在本机</small></div><ThemeToggle/></div></CardContent></Card>
      </section><section hidden={section !== "services"} className="gravity-section-stack">
        {appInfo?.platform === "win32" && closeMode && <div className="rounded-xl border p-4">
          <label>关闭窗口时
            <select className="ml-3 rounded-lg border bg-background p-2" value={closeMode}
              onChange={e => void window.gravity.settings.closeMode(e.target.value).then(setCloseMode).catch(() => setMessage({ok:false,text:"关闭方式保存失败"}))}>
              <option value="tray">最小化到托盘</option>
              <option value="quit">退出应用</option>
              <option value="ask">每次询问</option>
            </select>
          </label>
          <p className="mt-2 text-sm text-muted-foreground">退出应用会停止后台制作与定时发布。</p>
        </div>}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Server className="size-4" /> 服务与数据
          </CardTitle>
          <CardDescription>
            本地服务负责浏览器采集与发布，云端负责账号、订阅和业务数据同步。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <LocalServicePanel />
          <div className="space-y-2 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">云端同步</p>
              <Badge variant="secondary">{!apiUrl ? "正在检测" : apiUrl.effective ? "已配置" : "未配置"}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              采集结果与发布记录会保存到云端，使用这些功能仍需登录云端账号。
            </p>
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">高级设置 · 云端地址</summary>
            <div className="mt-3 space-y-2">
              <Label htmlFor="apiurl">云端服务地址</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="apiurl"
                  className="min-w-0 flex-1"
                  placeholder="https://你的云端域名"
                  value={apiUrlInput}
                  onChange={(e) => setApiUrlInput(e.target.value)}
                />
                <Button onClick={() => void saveApiUrl()} disabled={busy}>
                  {busy && !testing ? <Loader2 className="animate-spin" /> : null} 保存
                </Button>
              </div>
              {apiUrl && (
                <p className="break-all text-xs text-muted-foreground">
                  当前云端地址:{apiUrl.effective ?? "未配置（本地数据模式）"}
                  {!apiUrl.stored && apiUrl.effective ? "(来自环境变量 GRAVITY_API_URL)" : ""}
                </p>
              )}
              <p className="text-xs text-muted-foreground">此地址用于云端账号与数据同步，不能用本机通信地址代替。留空时使用环境配置；若也未配置，则保留本地数据模式。</p>
              {apiMessage && <p role="status" className={apiMessage.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>{apiMessage.text}</p>}
            </div>
          </details>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HardDrive className="size-4" /> 本地存储与缓存
          </CardTitle>
          <CardDescription>
            查看本机生成的视频、图片与画布缓存占用。清理临时缓存只会删除可自动重建的缩略图和导出临时文件，不会影响已保存的成片与素材库内容。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
              <div className="text-[11px] text-muted-foreground">全部本地素材</div>
              <div className="mt-0.5 text-sm font-semibold">
                {storageStats ? formatBytes(storageStats.assetsBytes) : "统计中…"}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
              <div className="text-[11px] text-muted-foreground">创作画布媒体</div>
              <div className="mt-0.5 text-sm font-semibold">
                {storageStats ? formatBytes(storageStats.canvasBytes) : "统计中…"}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
              <div className="text-[11px] text-muted-foreground">可清理临时缓存</div>
              <div className="mt-0.5 text-sm font-semibold">
                {storageStats ? formatBytes(storageStats.cacheBytes) : "统计中…"}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={storageBusy} onClick={() => void clearTempCache()}>
              {storageBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              清理临时缓存
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void window.gravity.settings.openDataDir?.()}
            >
              <FolderOpen className="size-3.5" />
              打开数据目录
            </Button>
            <Button variant="ghost" size="sm" disabled={storageBusy} onClick={() => void refreshStorageStats()}>
              <RefreshCw className="size-3.5" />
              刷新统计
            </Button>
          </div>
          {storageStats?.dataDir && (
            <p className="break-all font-mono text-[11px] text-muted-foreground">
              数据目录：{storageStats.dataDir}
            </p>
          )}
          {storageMsg && (
            <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">
              {storageMsg}
            </p>
          )}
        </CardContent>
      </Card>

      </section><section hidden={section !== "models"} className="gravity-section-stack">
      <div className="rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        <p className="font-semibold text-foreground">快速上手配置建议</p>
        <p className="mt-1">
          1. <strong className="text-foreground">必填（文案/规划/AI 导演）</strong>：在下方填入 DeepSeek Key 并点「测试直连模型（少量计费）」；
          2. <strong className="text-foreground">按需（AI 生图/生视频）</strong>：需要云端出图出视频时再填 MiniMax Key；创作画布中的本地 FFmpeg 标题卡/裁剪/合片免 Key 即可直接用。
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="size-4" /> DeepSeek API Key
            {status &&
              (status.configured ? (
                <Badge variant={status.accessError ? "secondary" : "success"}>{status.accessError ? "等待恢复读取" : status.envFallback ? "已配置(环境变量)" : "已配置"}</Badge>
              ) : (
                <Badge variant="secondary">未配置</Badge>
              ))}
          </CardTitle>
          <CardDescription>
            自备 Key(BYOK):在{" "}
            <a
              className="underline underline-offset-2"
              href="https://platform.deepseek.com"
              target="_blank"
              rel="noreferrer"
            >
              platform.deepseek.com
            </a>{" "}
            申请后填入。先连接文案服务，就能开始整理资料和写内容；图片与视频服务可在需要时再配置。未配置时只提供演示内容。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            {status?.accessError && <div role="status" className="space-y-2 text-sm"><p>{status.accessError}</p><Button variant="outline" size="sm" disabled={busy} onClick={() => void retryStoredKey("deepseek")}>重试读取密钥</Button></div>}
            <Label htmlFor="dskey">API Key</Label>
            <div className="flex gap-2">
              <Input
                id="dskey"
                type="password"
                placeholder="sk-..."
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
              />
              <Button onClick={() => void save()} disabled={busy || !keyInput.trim()}>
                {busy && !testing ? <Loader2 className="animate-spin" /> : null} 保存
              </Button>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void test()} loading={testing} disabled={busy || !status?.configured}>
              {testing ? "连接测试中…" : "测试直连模型（少量计费）"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void clear()} disabled={busy || !status?.configured}>
              清除
            </Button>
          </div>
          {message?.ok && status?.configured && onOpenWorkspace && <Button variant="outline" onClick={onOpenWorkspace}>回到下一步 <ArrowRight size={16}/></Button>}
          {message && (
            <div className="flex items-center gap-1.5 text-sm">
              {message.ok ? (
                <CheckCircle2 className="size-4 text-emerald-600" />
              ) : (
                <XCircle className="size-4 text-destructive" />
              )}
              <span className={message.ok ? "text-emerald-700" : "text-destructive"}>{message.text}</span>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            文字模型：{TEXT_MODEL_LABEL}（官方动态别名）（对话、内容生成、诊断、策略、复盘统一使用）。
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="size-4" /> MiniMax · 图片与视频
            {mmStatus &&
              (mmStatus.configured ? (
                <Badge variant={mmStatus.accessError ? "secondary" : "success"}>{mmStatus.accessError ? "等待恢复读取" : mmStatus.envFallback ? "已配置(环境变量)" : "已配置"}</Badge>
              ) : (
                <Badge variant="secondary">未配置</Badge>
              ))}
          </CardTitle>
          <CardDescription>
            国内站官方渠道，图片、H3 / 海螺视频与配音共用此密钥。在{" "}
            <a
              className="underline underline-offset-2"
              href="https://platform.minimaxi.com"
              target="_blank"
              rel="noreferrer"
            >
              platform.minimaxi.com
            </a>{" "}
            创建按量付费 API Key 后填入。密钥加密保存在本机，仅在调用时发送给 MiniMax 官方服务。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            {mmStatus?.accessError && <div role="status" className="space-y-2 text-sm"><p>{mmStatus.accessError}</p><Button variant="outline" size="sm" disabled={mmBusy} onClick={() => void retryStoredKey("minimax")}>重试读取密钥</Button></div>}
            <Label htmlFor="mmkey">API Key</Label>
            <div className="flex gap-2">
              <Input
                id="mmkey"
                type="password"
                placeholder="粘贴国内站按量付费 API Key"
                autoComplete="off"
                spellCheck={false}
                value={mmKeyInput}
                onChange={(e) => setMmKeyInput(e.target.value)}
              />
              <Button onClick={() => void saveMiniMax()} disabled={mmBusy || !mmKeyInput.trim()}>
                {mmBusy && !mmTesting ? <Loader2 className="animate-spin" /> : null} 保存
              </Button>
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void testMiniMax()}
              loading={mmTesting}
              disabled={mmBusy || !mmStatus?.configured}
            >
              {mmTesting ? "MiniMax 检测中…" : "测试 MiniMax 连接"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void clearMiniMax()} disabled={mmBusy || !mmStatus?.configured}>
              清除
            </Button>
          </div>
          {mmMessage && (
            <div className="flex items-center gap-1.5 text-sm">
              {mmMessage.ok ? (
                <CheckCircle2 className="size-4 text-emerald-600" />
              ) : (
                <XCircle className="size-4 text-destructive" />
              )}
              <span className={mmMessage.ok ? "text-emerald-700" : "text-destructive"}>{mmMessage.text}</span>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            H3 需要按量付费权限和可用余额。保存密钥仅完成本机配置，不代表已验证生成权限；首次生成会产生服务商费用。
          </p>
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground space-y-2">
            <p className="font-medium text-foreground">当前渠道：MiniMax 官方 · 国内站</p>
            <p>服务地址：api.minimaxi.com</p>
            <p>H3 视频：768P / 2K，单段 4–15 秒。到「内容工坊 → 视频创作」，竖屏选「标准」可测试 H3 768P；选「超清」使用 H3 2K。</p>
            <p>用户选择质量，系统匹配模型。普通横屏的标准 / 精细档仍使用海螺 2.3。</p>
          </div>
          <p className="text-xs text-muted-foreground">
            此入口适用于 platform.minimaxi.com 创建的密钥；国际站密钥不能用于当前国内渠道。          </p>
        </CardContent>
      </Card>

      </section><section hidden={section !== "help"} className="gravity-section-stack">
      <FeedbackCard />

      {appInfo && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <span>关于引力场 Gravity</span>
              <Badge variant="secondary">v{appInfo.version}</Badge>
              <Badge variant="outline">{formatPlatformLabel(appInfo.platform)}</Badge>
            </CardTitle>
            <CardDescription>
              查看当前桌面端版本信息，并随时检查是否有新版本可用。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={checkingUpdate}
                disabled={checkingUpdate || installingUpdate}
                onClick={() => void handleCheckForUpdates()}
              >
                {!checkingUpdate && <RefreshCw className="size-3.5" />}
                {checkingUpdate ? "正在检查更新…" : "检查更新"}
              </Button>
              {updateCheckResult?.status === "available" && (
                <Button
                  type="button"
                  size="sm"
                  loading={installingUpdate}
                  disabled={installingUpdate}
                  onClick={() => void handleDownloadAndInstallUpdate()}
                >
                  {installingUpdate
                    ? "正在下载更新…"
                    : `立即升级至 v${updateCheckResult.latestVersion ?? "最新版"}`}
                </Button>
              )}
            </div>
            {updateCheckResult && (
              <div role="status" className="flex items-center gap-1.5 text-sm">
                {updateCheckResult.status === "latest" ? (
                  <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
                ) : updateCheckResult.status === "available" ? (
                  <Sparkles className="size-4 shrink-0 text-primary" />
                ) : updateCheckResult.status === "dev" ? (
                  <AlertTriangle className="size-4 shrink-0 text-muted-foreground" />
                ) : (
                  <XCircle className="size-4 shrink-0 text-destructive" />
                )}
                <span
                  className={
                    updateCheckResult.status === "latest"
                      ? "text-emerald-700"
                      : updateCheckResult.status === "error"
                        ? "text-destructive"
                        : "text-muted-foreground"
                  }
                >
                  {updateCheckResult.message}
                </span>
              </div>
            )}
          </CardContent>
        </Card>
      )}
      </section></div>
        <aside className="gravity-settings-context" aria-label="当前环境概览">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">当前环境概览</CardTitle>
              <CardDescription>实时反映当前账号、运行模式与本机环境状态。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="!mt-0">
                <div className="!border-t-0 !pt-0">
                  <dt>登录账号</dt>
                  <dd>{sessionEmail || "未登录"}</dd>
                </div>
                <div>
                  <dt>当前工作空间</dt>
                  <dd>
                    {workspace?.profile?.name?.trim() || "尚未建档"}
                    {workspace?.profile?.kind ? ` · ${workspace.profile.kind === "personal" ? "个人创作" : "产品推广"}` : ""}
                  </dd>
                </div>
                <div>
                  <dt>服务运行模式</dt>
                  <dd>
                    {apiUrl?.effective && sessionEmail
                      ? "平台托管模式"
                      : status?.configured || mmStatus?.configured
                        ? "本机自备密钥（BYOK）"
                        : "本地演示模式"}
                  </dd>
                </div>
                <div>
                  <dt>云端服务地址</dt>
                  <dd className="font-mono text-xs">{apiUrl?.effective || "未配置（仅本机 SQLite）"}</dd>
                </div>
                <div>
                  <dt>密钥安全存储</dt>
                  <dd>{!safeStorage ? "检测中…" : safeStorage.available ? "系统级加密已启用" : "未启用系统加密"}</dd>
                </div>
                {appInfo && (
                  <div>
                    <dt>客户端版本</dt>
                    <dd>v{appInfo.version} · {formatPlatformLabel(appInfo.platform)}</dd>
                  </div>
                )}
              </dl>
              <div className="flex flex-wrap gap-2 border-t border-border pt-4">
                {section !== "models" && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setSection("models")}>
                    <KeyRound className="size-3.5" /> 模型服务
                  </Button>
                )}
                {section !== "services" && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setSection("services")}>
                    <HardDrive className="size-3.5" /> 本机与数据
                  </Button>
                )}
                {section !== "appearance" && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setSection("appearance")}>
                    外观偏好
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
