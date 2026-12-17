import { startGrowthLearning, stopGrowthLearning } from './analytics/growth/growthLearning';
import { openEmbeddedPublishPoc } from './publish/delivery/embeddedPublishPoc';
import { registerBrowserWorkspaceIpc } from './browserWorkspace';
import { registerCanvasIpc } from './production/canvas/canvasIpc';
import { startAccountAutomation,stopAccountAutomation } from './accounts/automation/accountAutomation';
import { windowSize, workspaceZoom } from "./windowLayout";
import { installWindowRecovery } from "./windowRecovery";
import { configureTrustedRenderer } from "./ipcSecurity";
import { registerCollectionIpc } from "./collection";
import { app, BrowserWindow, dialog, nativeImage, net, protocol, screen, shell } from "electron";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveSafeLocalMediaPath } from "./mediaProtocol";
import { loadAppCertificates } from "./certificateTrust";
import { getSetting, initStorage } from "./storage";
import { registerIpc } from "./ipc";
import { startPublisher } from "./publish/delivery/publisher";
import { startHealthCheck } from "./healthCheck";
import { startCommentFollowup } from "./comments/analysis/commentFollowup";
import { purgeExpiredArchivedProfiles, purgeExpiredAssets } from "./repo";
import { silentCheckForUpdates } from "./autoUpdate";
import { assertSafeStorageOrQuit } from "./secrets";
import { destroyTray, isQuitting, markQuitting, notifyBackgroundOnce, setupTray, shouldHideOnClose, trayReady } from "./tray";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "gravity-media",
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

function registerGravityMediaProtocol(): void {
  protocol.handle("gravity-media", async (request) => {
    try {
      const url = new URL(request.url);
      const rawPath = url.searchParams.get("path");
      if (!rawPath) return new Response("Missing path", { status: 400 });
      const rawRoot = join(app.getPath("userData"), "assets");
      const safePath = resolveSafeLocalMediaPath(rawRoot, rawPath);
      if (!safePath) return new Response("Forbidden", { status: 403 });
      return net.fetch(pathToFileURL(safePath).toString());
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

function createWindow(): BrowserWindow {
  const icon = nativeImage.createFromPath(join(app.getAppPath(), app.isPackaged
    ? "out/renderer/brand/gravity-icon.png" : "src/renderer/public/brand/gravity-icon.png"));
  const area = screen.getPrimaryDisplay().workAreaSize;
  const isWin = process.platform === "win32";
  const win = new BrowserWindow({
    ...windowSize(area),
    backgroundColor: "#0c131d",
    ...(isWin ? {
      titleBarStyle: "hidden" as const,
    } : {}),
    title: "引力场 Gravity",
    icon,
    show: false,
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.platform === "darwin" && !app.isPackaged && !icon.isEmpty()) app.dock?.setIcon(icon);
  if (isWin) {
    win.removeMenu();
    const isMainSender = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean =>
      event.senderFrame === win.webContents.mainFrame && !win.isDestroyed();
    win.webContents.ipc.on("gravity:caption-theme", (event, dark: unknown) => {
      if (!isMainSender(event) || typeof dark !== "boolean") return;
      win.setBackgroundColor(dark ? "#0c131d" : "#e8eef5");
    });
    win.webContents.ipc.on("gravity:window-minimize", (event) => {
      if (isMainSender(event)) win.minimize();
    });
    win.webContents.ipc.on("gravity:window-toggle-maximize", (event) => {
      if (!isMainSender(event)) return;
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    });
    win.webContents.ipc.on("gravity:window-close", (event) => {
      if (isMainSender(event)) win.close();
    });
    win.webContents.ipc.handle("gravity:window-is-maximized", (event) =>
      isMainSender(event) ? win.isMaximized() : false
    );
    const notifyMaximized = () => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send("gravity:window-maximized-changed", win.isMaximized());
      }
    };
    win.on("maximize", notifyMaximized);
    win.on("unmaximize", notifyMaximized);
  }
  configureTrustedRenderer(win.webContents);
  const fitWorkspace = () => {
    if (win.isDestroyed() || win.isMinimized() || win.webContents.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    if (width <= 0 || height <= 0) return;
    const zoom = workspaceZoom(width, height);
    if (Math.abs(win.webContents.getZoomFactor() - zoom) > 0.001) {
      win.webContents.setZoomFactor(zoom);
    }
  };
  win.webContents.on("dom-ready", fitWorkspace);
  win.on("resize", fitWorkspace);
  win.on("restore", fitWorkspace);
  screen.on("display-metrics-changed", fitWorkspace);
  win.once("closed", () => screen.off("display-metrics-changed", fitWorkspace));


  // Windows:关窗**收进托盘**,不退出 —— 无人值守的调度器跑在主进程里,退出等于把
  // 「到点自动发」一起关掉(docs/41 §8.3)。托盘没建起来时不拦,否则窗口关了又没有托盘,
  // 应用就成了找不回也关不掉的幽灵进程。macOS / Linux 行为不变(理由见 tray.ts)。
  win.on("close", (event) => {
    if (!shouldHideOnClose(process.platform, trayReady(), isQuitting())) return;
    event.preventDefault();
    const mode = getSetting("close_mode");
    const choice = mode === "ask" ? dialog.showMessageBoxSync(win, {
      type: "question", buttons: ["最小化到托盘", "退出应用", "取消"], cancelId: 2, defaultId: 0,
      message: "关闭引力场", detail: "退出应用将停止后台制作与定时发布。"
    }) : mode === "quit" ? 1 : 0;
    if (choice === 2) return;
    if (choice === 1) { setImmediate(() => { markQuitting(); app.quit(); }); return; }
    win.hide();
    notifyBackgroundOnce();
  });

  setupTray(win);

  // 外链一律走系统浏览器,但只放行 http/https —— 渲染层已有一道白名单,
  // 这里是第二道:url 最终交给操作系统执行,file:// / smb:// / search-ms:
  // 之类一旦漏过去就是任意本地文件访问或(Windows 上)凭据外泄。
  win.webContents.setWindowOpenHandler(({ url }) => {
    let ok = false;
    try {
      const p = new URL(url).protocol.toLowerCase();
      ok = p === "http:" || p === "https:";
    } catch {
      ok = false;
    }
    if (ok) shell.openExternal(url);
    else console.warn("[gravity] 已拦截非 http(s) 外链:", url.slice(0, 120));
    return { action: "deny" };
  });

  installWindowRecovery(win, () => !app.isPackaged && process.env["ELECTRON_RENDERER_URL"]
    ? win.loadURL(process.env["ELECTRON_RENDERER_URL"])
    : win.loadFile(join(__dirname, "../renderer/index.html")));

  return win;
}

const primaryInstance = app.requestSingleInstanceLock();

if (!primaryInstance) {
  // 两个主进程会各自监听同名采集管道，浏览器插件可能连到用户看不见的旧窗口。
  // 第二次启动直接退出，由主实例的 second-instance 事件负责把现有窗口带到前台。
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  void app.whenReady().then(() => {
    // 打包版强制系统安全凭据存储；开发可继续运行，但不能保存明文密钥。
    if (!assertSafeStorageOrQuit()) return;

    // Trust only app-private certificates, retaining the normal public trust store.
    // This must precede any API requests; setting NODE_EXTRA_CA_CERTS after launch has no effect.
    const certificateCount = loadAppCertificates(app.getPath("userData"));
    if (certificateCount) console.log("[gravity] 已加载应用 HTTPS 证书:", certificateCount);

    initStorage();
    // 启动时清一次回收站 15 天以上的素材(PR #114 🟠 #2)
    // 本地模式启动即清;API 模式依赖登录态(无 token 会 401,issue #82 — 静默忽略)
    void purgeExpiredAssets().catch((err) => {
      console.error("[gravity] 启动时清理回收站失败:", err);
    });
    // 启动时清一次归档超过 15 天的档案(M2 多档案):硬删 DB + 业务数据 + 素材目录
    void purgeExpiredArchivedProfiles(15).catch((err) => {
      console.error("[gravity] 启动时清理过期归档档案失败:", err);
    });
    registerIpc();
    registerCollectionIpc();
    registerBrowserWorkspaceIpc();
    registerCanvasIpc();
    registerGravityMediaProtocol();
    // ②段自动发布:两个调度器必须在这里启动,否则 publish_jobs 里 queued 的 job
    // 永远不会被扫到 —— 整条自动发布链路是死的(评审 #180 blocker ①)。
    // 两者内部都有 `if (timer) return` 幂等守卫,重复调用安全。
    startPublisher();
    startHealthCheck();
    // §3 段(PR-C):评论跟进调度器。默认 enabled=0,内部 return,不挂 timer;
    // 用户在 Settings 开启后会立即跑一次 tick,之后每 intervalMin 跑。
    // (PR-C 把它从「只发提醒」改成了「可选地调 LLM 起草」,所以默认关 + 有 consent 门禁)
    startCommentFollowup();
    startAccountAutomation();
    startGrowthLearning();
    const mainWindow = createWindow();
    // 开发期内嵌发布 PoC：GRAVITY_POC_EMBEDDED=1 pnpm dev
    // 视图挂在主窗口里，共享主窗口登录态；不进入生产。见 docs/54 §3.5。
    if (!app.isPackaged && process.env.GRAVITY_POC_EMBEDDED === "1") openEmbeddedPublishPoc(mainWindow);
    // 评审 §3 M2 段:静默检查更新(dev 环境内部跳过;prod 启动 5s 后查 GitHub Releases)
    void silentCheckForUpdates();
    console.log("[gravity] app ready, window created");

    app.on("activate", () => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) createWindow();
      else { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
    });
  }).catch(error => {
    // 启动失败必须可见，不能留下没有主窗口、再次点击也打不开的进程。
    const message = error instanceof Error ? error.message : String(error);
    try { writeFileSync(join(app.getPath("userData"), "startup-error.log"), message, { mode: 0o600 }); } catch {}
    dialog.showErrorBox("Gravity 启动未完成", message);
    app.quit();
  });
}

// 「退出」这件事此后只有两个来源:托盘菜单,和系统关机 —— 两者都会走 before-quit。
// 标记一置,窗口的 close 就不再拦(否则「退出」会被自己的关窗逻辑吃掉)。
app.on("before-quit", () => { stopAccountAutomation(); stopGrowthLearning(); markQuitting(); destroyTray(); });

app.on("window-all-closed", () => {
  // darwin 照旧不退(Dock 里还在);Windows 上**托盘建起来了就不退** —— 关窗那一步已经
  // 改成隐藏,能走到这里说明托盘没建成,那就保持老行为,别把人困住。Linux 不建托盘,
  // 所以它走的永远是老路。
  if (process.platform !== "darwin" && !trayReady()) app.quit();
});
