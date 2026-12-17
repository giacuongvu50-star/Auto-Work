import { app, dialog, shell } from "electron";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { API_URL_KEY, apiBaseUrl, apiV1, getApiToken } from "./apiClient";
import { validateApiBaseUrl } from "./apiTransport";
import { checkedAssetPath } from "./assets/library/assetOpen";
import {
  forgetLocalAuthSession,
  register,
  requestPasswordReset,
  resolveSession,
  signIn,
  signOut,
} from "./auth";
import { sanitizeAndLog } from "./errorSanitize";
import { secureHandle } from "./ipcSecurity";
import { clearLocalTempCache, inspectLocalStorageStats } from "./localStorageCleanup";
import { testMiniMaxKey } from "./media/providers/minimaxKeyTest";
import {
  clearDeepseekKey,
  clearMiniMaxKey,
  getDeepseekKey,
  getMiniMaxKey as getStoredMiniMaxKey,
  keyStatus,
  minimaxKeyStatus,
  retryKeyAccess,
  safeStorageStatus,
  setDeepseekKey,
  setMiniMaxKey,
} from "./secrets";
import { deleteSetting, getSetting, setSetting } from "./storage";

/** 注册设置、API Key 检测、云端地址、系统应用信息、隐私导出与账号会话 IPC */
export function registerSettingsAndAuthIpc(): void {
  secureHandle("settings:local-media", async () => (await import("./media/video/checkMedia")).checkLocalMedia());
  secureHandle("settings:close-mode", (_event, value?: string) => {
    if (value !== undefined) {
      if (!["tray", "quit", "ask"].includes(value)) throw new Error("无效的关闭方式");
      setSetting("close_mode", value);
    }
    return getSetting("close_mode") ?? "tray";
  });
  secureHandle("settings:retry-key-access", (_e, provider: "deepseek" | "minimax") => {
    if (!["deepseek", "minimax"].includes(provider)) throw new Error("密钥类型无效");
    return retryKeyAccess(provider);
  });
  secureHandle("settings:key-status", () => keyStatus());
  secureHandle("settings:set-key", (_e, key: string) => setDeepseekKey(key));
  secureHandle("settings:clear-key", () => clearDeepseekKey());
  // MiniMax(海螺)Key:图片生成用,与 DeepSeek 分开存(两个服务商,轮换互不影响)
  secureHandle("settings:minimax-key-status", () => minimaxKeyStatus());
  secureHandle("settings:minimax-set-key", (_e, key: string) => setMiniMaxKey(key));
  secureHandle("settings:minimax-clear-key", () => clearMiniMaxKey());
  secureHandle("settings:minimax-test-key", () =>
    testMiniMaxKey(getStoredMiniMaxKey(), fetch, (err) => sanitizeAndLog(err, "settings:minimax-test-key")),
  );
  // 评审 #4:启动 safeStorage 检查状态(Settings 显示警告徽章用)
  secureHandle("settings:safe-storage-status", () => safeStorageStatus());
  secureHandle("settings:test-key", async () => {
    const key = getDeepseekKey();
    if (!key) return { ok: false, message: "未配置 Key" };
    try {
      const res = await fetch("https://api.deepseek.com/models", {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (res.ok) return { ok: true, message: "连接成功,Key 有效" };
      if (res.status === 401) return { ok: false, message: "Key 无效(401),请检查是否复制完整" };
      return { ok: false, message: `连接异常:HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, message: `网络错误:${sanitizeAndLog(err, "settings:test-key")}` };
    }
  });

  secureHandle("app:info", () => ({
    version: app.getVersion(),
    platform: process.platform,
    userData: app.getPath("userData"),
  }));

  secureHandle("settings:storage-stats", () =>
    inspectLocalStorageStats(app.getPath("userData"), app.getPath("temp")),
  );
  secureHandle("settings:clear-cache", () =>
    clearLocalTempCache(app.getPath("userData"), app.getPath("temp")),
  );
  secureHandle("settings:open-data-dir", async () => {
    const err = await shell.openPath(app.getPath("userData"));
    return err ? { ok: false, error: err } : { ok: true };
  });

  /**
   * 用系统默认程序打开素材文件（只允许打开素材目录内的常规文件）。
   */
  secureHandle("shell:open-path", async (_e, filePath: string) => {
    try {
      const resolved = await checkedAssetPath(join(app.getPath("userData"), "assets"), filePath);
      const err = await shell.openPath(resolved);
      return err ? { ok: false, error: err } : { ok: true };
    } catch {
      return { ok: false, error: "无法打开该素材，请确认它是素材目录内的常规图片或视频文件" };
    }
  });

  // ---- 服务地址(打包分发后的 API 配置途径,见 apiClient) ----
  secureHandle("settings:get-api-url", () => ({
    stored: getSetting(API_URL_KEY),
    effective: apiBaseUrl(),
  }));
  secureHandle("settings:set-api-url", (_e, url: string) => {
    const trimmed = validateApiBaseUrl(url ?? "");
    const previous = apiBaseUrl();
    if (trimmed) setSetting(API_URL_KEY, trimmed);
    else deleteSetting(API_URL_KEY);
    if (previous !== apiBaseUrl()) forgetLocalAuthSession();
    return { stored: getSetting(API_URL_KEY), effective: apiBaseUrl() };
  });

  // ---- 会话与隐私(API 模式走服务端账号,mock 模式写本地标记,见 auth.ts)----
  secureHandle("privacy:status", () => (!apiBaseUrl() || !getApiToken() ? { request: null } : apiV1.privacyStatus()));
  secureHandle("privacy:action", async (_e, action: unknown, password: unknown) => {
    if (
      !["export", "request", "cancel"].includes(String(action)) ||
      typeof password !== "string" ||
      !password ||
      password.length > 128
    ) {
      throw new Error("请填写当前密码并选择有效操作");
    }
    const token = getApiToken();
    const base = apiBaseUrl();
    if (!token || !base) throw new Error("请先登录云端账号");
    if (action !== "export") return apiV1.privacyAction(action as "request" | "cancel", password);
    const selected = await dialog.showSaveDialog({
      title: "导出云端业务数据",
      defaultPath: `Gravity-data-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON 数据", extensions: ["json"] }],
    });
    if (selected.canceled || !selected.filePath) return { cancelled: true };
    if (getApiToken() !== token || apiBaseUrl() !== base) throw new Error("账号已切换，请重新导出");
    const data = await apiV1.privacyAction("export", password);
    if (getApiToken() !== token || apiBaseUrl() !== base) throw new Error("账号已切换，本次未写入文件");
    writeFileSync(selected.filePath, JSON.stringify(data, null, 2), { mode: 0o600 });
    return { ok: true, message: "云端业务数据已导出；本地素材文件请另行备份。" };
  });
  secureHandle("auth:session", () => resolveSession());
  secureHandle("auth:sign-in", (_e, email: string, password: string) => signIn(email, password));
  secureHandle("auth:register", (_e, email: string, password: string) => register(email, password));
  secureHandle("auth:sign-out", () => signOut());
  secureHandle("auth:forgot-password", (_e, email: string) => requestPasswordReset(email));
}
