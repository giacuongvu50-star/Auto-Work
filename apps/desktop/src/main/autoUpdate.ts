import { hasActiveGenerations } from "./media/usage/generationActivity";
/**
 * 评审 §3 M2 段:自动更新(electron-updater)。
 *
 * 设计要点:
 * - 启动时静默 checkForUpdates(不打扰用户),有新版本 emit 'auto-update:available' 给 renderer
 * - 用户在 UI 点「升级」→ 调 installUpdate() 立即退出安装
 * - dev 环境(`!app.isPackaged`)跳过 —— 避免 pnpm dev 误触发更新查
 * - 静默 throttle:同一版本号不重复提醒(GitHub release 唯一性保证,这里
 *   仍加层防御避免 race)
 *
 * 不在 IPC 注册时拉取(prod 路径才走),改在 index.ts app.whenReady 后显式调
 * `silentCheckForUpdates()`,语义更清晰。
 *
 * ⚠️ 上线前必做:
 * - 第一次 publish 必须含 mac/win/linux 的 *.blockmap + latest-*.yml
 * - CI 触发 `electron-builder --publish always` 自动上传(见 release.yml)
 * - 用户跑过 0.1.0 → 0.2.0 自动检测升级,首次启动 5s 内静默查
 */

import { app } from "electron";
import { emitToRenderer } from "./events";
// 简易 log helper,生产走 stdout(stop'd 系统自带 systemd-journal / filebeat 收集)
function log(msg: string): void {
  console.log(msg);
}

/** electron-updater 的 AutoUpdater 类型(动态 import 后的值)。 */
type AutoUpdater = {
  on(event: string, cb: (...args: unknown[]) => void): void;
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  channel: string | null;
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(): void;
};

/** 拿 autoUpdater 实例(动态 import 让 vitest mock 能拦截) */
async function getAutoUpdater(): Promise<AutoUpdater> {
  // 生产路径用 ES module(electron-vite 打包走 ESM);vitest 测试里
  // vi.mock("electron-updater") 拦截动态 import 返回 mock 对象
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mod = await import("electron-updater" as any);
  return (mod as { autoUpdater: AutoUpdater }).autoUpdater;
}

/** 开发环境不挂 updater(否则 pnpm dev 触发 update 检查,误报) */
function isDevEnv(): boolean {
  return !app.isPackaged || process.env.NODE_ENV === "development";
}

let lastNotifiedVersion: string | null = null;
const installationGuards = new Map<string, () => boolean>();
let installing = false;

/** 主进程注册实际任务状态，渲染进程不能绕过安装检查。 */
export function registerUpdateGuard(name: string, busy: () => boolean): void {
  installationGuards.set(name, busy);
}

function assertReadyToInstall(): void {
  if (hasActiveGenerations() || [...installationGuards.values()].some(busy => busy())) {
    throw new Error("仍有生成或发布任务正在执行，请等待任务完成后再安装更新。");
  }
}

/** 启动时静默检查更新。dev 环境直接 return。 */
export async function silentCheckForUpdates(): Promise<void> {
  if (isDevEnv()) {
    log("[auto-update] dev 环境,跳过 update 检查");
    return;
  }
  const autoUpdater = await getAutoUpdater();
  if (autoUpdater.channel === null) {
    // 没设 channel 时强制 default(防止 GitHub Releases publish 后 channel 为 null)
    autoUpdater.channel = "latest";
  }
  autoUpdater.autoDownload = false; // 不要自动下,等用户点「升级」
  autoUpdater.autoInstallOnAppQuit = false; // 不要自动装,等用户确认
  autoUpdater.on("update-available", (info: unknown) => {
    const version =
      typeof info === "object" && info && "version" in info
        ? String((info as { version: unknown }).version)
        : "unknown";
    if (lastNotifiedVersion === version) return;
    lastNotifiedVersion = version;
    log(`[auto-update] 新版本可用:${version}`);
    emitToRenderer("auto-update:available", { version, currentVersion: app.getVersion() });
  });
  autoUpdater.on("update-not-available", () => {
    log("[auto-update] 已是最新");
  });
  autoUpdater.on("download-progress", (progress: unknown) => {
    if (typeof progress === "object" && progress && "percent" in progress) {
      emitToRenderer("auto-update:download-progress", {
        percent: (progress as { percent: number }).percent,
      });
    }
  });
  autoUpdater.on("update-downloaded", (info: unknown) => {
    const version =
      typeof info === "object" && info && "version" in info
        ? String((info as { version: unknown }).version)
        : "unknown";
    log(`[auto-update] 下载完成:${version}`);
    emitToRenderer("auto-update:downloaded", { version });
  });
  autoUpdater.on("error", (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    log(`[auto-update] 错误:${msg}`);
    emitToRenderer("auto-update:error", { message: msg });
  });

  // fire-and-forget;renderer 收到 'auto-update:available' 再决定是否弹 toast
  void autoUpdater.checkForUpdates().catch((err: unknown) => {
    log(`[auto-update] checkForUpdates 失败:${err instanceof Error ? err.message : String(err)}`);
  });
}

export interface ManualUpdateCheckResult {
  status: "dev" | "available" | "latest" | "error";
  currentVersion: string;
  latestVersion?: string;
  message: string;
}

/** 用户在设置页主动点「检查更新」时触发，返回清晰中文状态而不抛底层异常。 */
export async function checkForUpdatesNow(): Promise<ManualUpdateCheckResult> {
  const currentVersion = app.getVersion();
  if (isDevEnv()) {
    return {
      status: "dev",
      currentVersion,
      message: "当前为本地开发构建，正式安装包支持自动检查与一键升级。",
    };
  }
  try {
    const autoUpdater = await getAutoUpdater();
    if (autoUpdater.channel === null) {
      autoUpdater.channel = "latest";
    }
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    const result = (await autoUpdater.checkForUpdates()) as
      | { updateInfo?: { version?: unknown } }
      | null
      | undefined;
    const latestVersion =
      result?.updateInfo && typeof result.updateInfo.version === "string"
        ? result.updateInfo.version.trim()
        : undefined;
    if (latestVersion && latestVersion !== currentVersion) {
      lastNotifiedVersion = latestVersion;
      emitToRenderer("auto-update:available", { version: latestVersion, currentVersion });
      return {
        status: "available",
        currentVersion,
        latestVersion,
        message: `发现新版本 v${latestVersion}（当前 v${currentVersion}），可立即下载并安装更新。`,
      };
    }
    return {
      status: "latest",
      currentVersion,
      latestVersion: latestVersion || currentVersion,
      message: `当前已是最新版本（v${currentVersion}）。`,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    log(`[auto-update] 手动检查更新失败:${raw}`);
    return {
      status: "error",
      currentVersion,
      message: "暂时无法连接更新服务，请检查网络或稍后再试。",
    };
  }
}

/** 用户在 UI 点「升级」→ 立即下载 + 退出安装 */
export async function downloadAndInstallUpdate(): Promise<{ ok: boolean; error?: string }> {
  if (isDevEnv()) {
    return { ok: false, error: "dev 环境不能安装更新" };
  }
  if (installing) return { ok: false, error: "更新正在下载或安装，请勿重复操作。" };
  installing = true;
  try {
    assertReadyToInstall();
    const autoUpdater = await getAutoUpdater();
    await autoUpdater.downloadUpdate();
    assertReadyToInstall();
    // downloadUpdate 完成后调 quitAndInstall,会重启 app 并装新版
    autoUpdater.quitAndInstall();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    installing = false;
  }
}
