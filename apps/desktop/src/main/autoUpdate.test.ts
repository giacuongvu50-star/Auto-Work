import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 评审 §3 M2 段:auto-update 决策逻辑测试。
 *
 * 注:autoUpdate.ts 走 ESM 动态 import 拿 electron-updater(vitest mock 能拦),
 * 这里用 vi.mock + vi.mocked 验证环境判断 / 事件通知 / dev 跳过 / 重复节流。
 */

// vi.hoisted 保证 mockAutoUpdater 在 factory hoist 之前就准备好,
// 让 vi.mock factory 可以闭包引用(打破 "no top-level variables" 限制)
const mockUpdater = vi.hoisted(() => {
  const on = vi.fn();
  const checkForUpdates = vi.fn().mockResolvedValue(undefined);
  const downloadUpdate = vi.fn().mockResolvedValue(undefined);
  const quitAndInstall = vi.fn();
  return {
    autoUpdater: {
      on,
      autoDownload: false,
      autoInstallOnAppQuit: false,
      channel: null as string | null,
      checkForUpdates,
      downloadUpdate,
      quitAndInstall,
    },
    emit: vi.fn(),
  };
});

vi.mock("./events", () => ({ emitToRenderer: mockUpdater.emit }));

let mockApp = {
  isPackaged: true,
  getVersion: vi.fn().mockReturnValue("0.1.0"),
};

vi.mock("electron", () => ({
  app: {
    // 用 getter 让 test 阶段改 mockApp.isPackaged 即时生效(直接 isPackaged: mockApp.isPackaged
    // 是 hoist 时求值,会固定为 true)
    get isPackaged() {
      return mockApp.isPackaged;
    },
    get getVersion() {
      return mockApp.getVersion;
    },
  },
}));

vi.mock("electron-updater", () => ({
  default: { autoUpdater: mockUpdater.autoUpdater },
  autoUpdater: mockUpdater.autoUpdater,
}));

// 单次导入 autoUpdate —— vi.mock + vi.hoisted 保证 mockAutoUpdater 始终是同一个
// 实例(mock factory 不重跑,因为 vi.mock 只在第一次 require 时跑)。
const autoUpdateModule = (await import("./autoUpdate")) as typeof import("./autoUpdate");

beforeEach(() => {
  autoUpdateModule.registerUpdateGuard("test", () => false);
  // 每个 case 自己的初始 mock 状态
  mockUpdater.autoUpdater.on.mockClear();
  mockUpdater.autoUpdater.checkForUpdates.mockClear();
  mockUpdater.autoUpdater.downloadUpdate.mockReset().mockResolvedValue(undefined);
  mockUpdater.autoUpdater.quitAndInstall.mockReset();
  mockUpdater.autoUpdater.autoDownload = false;
  mockUpdater.autoUpdater.autoInstallOnAppQuit = false;
  mockUpdater.autoUpdater.channel = null;
  mockUpdater.emit.mockClear();
  delete process.env.NODE_ENV;
  // 重置 app 状态到默认(每个 case 自己设)
  mockApp.isPackaged = true;
  mockApp.getVersion = vi.fn().mockReturnValue("0.1.0");
});

describe("更新安装任务保护", () => {
  it("正在生成时不下载、不退出", async () => {
    autoUpdateModule.registerUpdateGuard("test", () => true);
    const result = await autoUpdateModule.downloadAndInstallUpdate();
    expect(result.ok).toBe(false);
    expect(mockUpdater.autoUpdater.downloadUpdate).not.toHaveBeenCalled();
    expect(mockUpdater.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });
  it("下载期间出现任务，下载完成也不退出", async () => {
    let busy = false;
    autoUpdateModule.registerUpdateGuard("test", () => busy);
    mockUpdater.autoUpdater.downloadUpdate.mockImplementationOnce(async () => { busy = true; });
    expect((await autoUpdateModule.downloadAndInstallUpdate()).ok).toBe(false);
    expect(mockUpdater.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });
});

afterEach(() => {
  delete process.env.NODE_ENV;
});

describe("isDevEnv + 静默检查(dev 环境跳过)", () => {
  it("app.isPackaged = false → dev 跳过 checkForUpdates", async () => {
    mockApp.isPackaged = false;
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();
    expect(mockUpdater.autoUpdater.on).not.toHaveBeenCalled();
    expect(mockUpdater.autoUpdater.checkForUpdates).not.toHaveBeenCalled();
  });

  it("app.isPackaged = true + NODE_ENV=development → dev 跳过", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "development";
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();
    expect(mockUpdater.autoUpdater.on).not.toHaveBeenCalled();
  });

  it("app.isPackaged = true + NODE_ENV 不在 dev → 走 prod 路径", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();
    // 注册了 5 个事件监听
    expect(mockUpdater.autoUpdater.on).toHaveBeenCalledTimes(5);
    // 检查更新被触发
    expect(mockUpdater.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it("prod 路径 channel 为 null → 强制 'latest'", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    mockUpdater.autoUpdater.channel = null;
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();
    expect(mockUpdater.autoUpdater.channel).toBe("latest");
  });

  it("prod 路径 channel 已设 → 不覆盖", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    mockUpdater.autoUpdater.channel = "beta";
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();
    expect(mockUpdater.autoUpdater.channel).toBe("beta");
  });
});

describe("update-available 事件 → emit 到 renderer", () => {
  it("新版本可用 → emit auto-update:available(version, currentVersion)", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();

    // 找到 update-available 监听器
    const calls = mockUpdater.autoUpdater.on.mock.calls;
    const updateAvailableCall = calls.find((c) => c[0] === "update-available");
    expect(updateAvailableCall).toBeDefined();
    const listener = updateAvailableCall![1] as (info: { version: string }) => void;
    listener({ version: "0.2.0" });
    expect(mockUpdater.emit).toHaveBeenCalledWith("auto-update:available", {
      version: "0.2.0",
      currentVersion: "0.1.0",
    });
  });

  it("同版本号重复通知被节流(防 race / 多窗口)", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();
    const calls = mockUpdater.autoUpdater.on.mock.calls;
    const listener = calls.find((c) => c[0] === "update-available")![1] as (info: { version: string }) => void;
    // 用独特版本号避免与前一 case 的 0.2.0 节流状态冲突(lastNotifiedVersion 是模块级变量)
    listener({ version: "9.9.9-throttle-test" });
    listener({ version: "9.9.9-throttle-test" });
    listener({ version: "9.9.9-throttle-test" });
    // emit 只调一次
    expect(mockUpdater.emit).toHaveBeenCalledTimes(1);
  });

  it("update-downloaded → emit auto-update:downloaded", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();
    const calls = mockUpdater.autoUpdater.on.mock.calls;
    const listener = calls.find((c) => c[0] === "update-downloaded")![1] as (info: { version: string }) => void;
    listener({ version: "0.2.0" });
    expect(mockUpdater.emit).toHaveBeenCalledWith("auto-update:downloaded", {
      version: "0.2.0",
    });
  });

  it("download-progress → emit auto-update:download-progress(percent)", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();
    const calls = mockUpdater.autoUpdater.on.mock.calls;
    const listener = calls.find((c) => c[0] === "download-progress")![1] as (info: { percent: number }) => void;
    listener({ percent: 42.5 });
    expect(mockUpdater.emit).toHaveBeenCalledWith("auto-update:download-progress", {
      percent: 42.5,
    });
  });

  it("error → emit auto-update:error(message)", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    const mod = autoUpdateModule;
    await mod.silentCheckForUpdates();
    const calls = mockUpdater.autoUpdater.on.mock.calls;
    const listener = calls.find((c) => c[0] === "error")![1] as (err: Error) => void;
    listener(new Error("NETWORK_DOWN"));
    expect(mockUpdater.emit).toHaveBeenCalledWith("auto-update:error", {
      message: "NETWORK_DOWN",
    });
  });
});

describe("downloadAndInstallUpdate(用户点「升级」触发的路径)", () => {
  it("dev 环境返 ok:false + error(避免误装)", async () => {
    mockApp.isPackaged = false;
    const mod = autoUpdateModule;
    const r = await mod.downloadAndInstallUpdate();
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/dev|不能/);
    expect(mockUpdater.autoUpdater.downloadUpdate).not.toHaveBeenCalled();
    expect(mockUpdater.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });

  it("prod 路径:downloadUpdate → quitAndInstall 顺序执行", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    const mod = autoUpdateModule;
    const r = await mod.downloadAndInstallUpdate();
    expect(r.ok).toBe(true);
    expect(mockUpdater.autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdater.autoUpdater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it("downloadUpdate 抛错 → ok:false + err.message(不让 quitAndInstall)", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    mockUpdater.autoUpdater.downloadUpdate = vi
      .fn()
      .mockRejectedValue(new Error("NETWORK"));
    const mod = autoUpdateModule;
    const r = await mod.downloadAndInstallUpdate();
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/NETWORK/);
    expect(mockUpdater.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });
});

describe("checkForUpdates 失败容错", () => {
  it("checkForUpdates reject → 不向上抛(promise chain 吞掉)", async () => {
    mockApp.isPackaged = true;
    process.env.NODE_ENV = "production";
    mockUpdater.autoUpdater.checkForUpdates = vi
      .fn()
      .mockRejectedValue(new Error("NETWORK_INITIAL"));
    const mod = autoUpdateModule;
    // 静默调,不抛
    expect(async () => await mod.silentCheckForUpdates()).not.toThrow();
  });
});

describe("直接媒体任务更新保护", () => {
  it("并发生成尚有一项未结束时不能安装，失败释放计数后可以安装", async () => {
    const { trackGeneration, hasActiveGenerations } = await import("./media/usage/generationActivity");
    let finish!: () => void;
    let fail!: (error: Error) => void;
    const image = trackGeneration(() => new Promise<void>(resolve => { finish = resolve; }));
    const video = trackGeneration(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
    const first = image(), second = video();
    const rejected = expect(second).rejects.toThrow("生成失败");
    expect((await autoUpdateModule.downloadAndInstallUpdate()).ok).toBe(false);
    finish(); await first;
    expect(hasActiveGenerations()).toBe(true);
    expect((await autoUpdateModule.downloadAndInstallUpdate()).ok).toBe(false);
    expect(mockUpdater.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    fail(new Error("生成失败")); await rejected;
    expect(hasActiveGenerations()).toBe(false);
    expect((await autoUpdateModule.downloadAndInstallUpdate()).ok).toBe(true);
  });
  it("下载期间启动直接生成任务，安装前再次阻止退出", async () => {
    const { trackGeneration } = await import("./media/usage/generationActivity");
    let finish!: () => void;
    let task!: Promise<void>;
    mockUpdater.autoUpdater.downloadUpdate.mockImplementationOnce(async () => {
      task = trackGeneration(() => new Promise<void>(resolve => { finish = resolve; }))();
    });
    expect((await autoUpdateModule.downloadAndInstallUpdate()).ok).toBe(false);
    expect(mockUpdater.autoUpdater.quitAndInstall).not.toHaveBeenCalled();
    finish(); await task;
  });
});
