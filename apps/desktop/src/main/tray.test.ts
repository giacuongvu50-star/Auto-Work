import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 托盘的决策逻辑。
 *
 * 只测「关窗该不该拦」这一件事,因为它错一次的两种后果都很难受:
 * - 该拦没拦:Windows 上点 ✕ 就把无人值守的调度器一起杀了(这正是加托盘的起因);
 * - 不该拦却拦了:托盘没建起来时窗口藏了又找不回,应用变成杀不掉的幽灵进程。
 *
 * 托盘本身(图标、菜单、气泡)要真的 Electron 才跑得起来,那部分留给真机清单
 * (docs/collection/windows.md 的验收)。
 */
vi.mock("electron", () => ({
  app: { quit: vi.fn() },
  Menu: { buildFromTemplate: vi.fn(() => ({})) },
  nativeImage: { createFromDataURL: vi.fn(() => ({})) },
  Tray: vi.fn(),
}));

let tray: typeof import("./tray");

beforeEach(async () => {
  vi.resetModules();
  tray = await import("./tray");
});

describe("关窗时收进托盘还是真退出", () => {
  it("Windows:托盘在且不是在退出 → 收进托盘", () => {
    expect(tray.shouldHideOnClose("win32", true, false)).toBe(true);
  });

  /**
   * Linux 上「托盘建出来却不显示」是常见现场(缺 StatusNotifier / libappindicator),
   * 那时藏窗口 = 应用找不回也关不掉。插件路径本来也只支持 win32 / darwin,不值得冒这个险。
   */
  it("Linux 不收托盘,行为与从前一致", () => {
    expect(tray.shouldHideOnClose("linux", true, false)).toBe(false);
  });

  it("托盘没建起来 → 不拦(否则窗口关了人也找不回应用)", () => {
    expect(tray.shouldHideOnClose("win32", false, false)).toBe(false);
  });

  it("正在退出 → 不拦(否则托盘菜单的「退出」会被自己的关窗逻辑吃掉)", () => {
    expect(tray.shouldHideOnClose("win32", true, true)).toBe(false);
  });

  it("macOS 行为不变:那边 Dock 就是托盘,关窗照旧由 window-all-closed 决定", () => {
    expect(tray.shouldHideOnClose("darwin", true, false)).toBe(false);
  });
});

describe("退出标记", () => {
  it("默认不是在退出;markQuitting 之后关窗不再拦", () => {
    expect(tray.isQuitting()).toBe(false);
    expect(tray.shouldHideOnClose("win32", true, tray.isQuitting())).toBe(true);
    tray.markQuitting();
    expect(tray.isQuitting()).toBe(true);
    expect(tray.shouldHideOnClose("win32", true, tray.isQuitting())).toBe(false);
  });

  it("非 Windows 不建托盘(setupTray 直接返回 null,trayReady 保持假)", () => {
    expect(tray.trayReady()).toBe(false);
    const original = process.platform;
    for (const platform of ["darwin", "linux"]) {
      Object.defineProperty(process, "platform", { value: platform, configurable: true });
      expect(tray.setupTray({} as never)).toBeNull();
      expect(tray.trayReady()).toBe(false);
    }
    Object.defineProperty(process, "platform", { value: original, configurable: true });
  });
});
