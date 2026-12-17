// 引力场 Gravity · 系统托盘(Windows)
//
// ## 为什么要有它
//
// 无人值守发布的调度器(`startPublisher`)跑在**主进程**里。macOS 上关掉窗口应用还活着
// (`window-all-closed` 对 darwin 不退出),到点照发;Windows 上点一下 ✕ 就是 `app.quit()`
// —— 整条「到点自动发」随之停摆,而界面**什么都不会说**。用户以为排好的任务会自己发出去,
// 实际上应用早退了(见 docs/41 §8.3)。
//
// 所以 Windows 上:关窗 = 收进托盘继续跑,**退出只有一条明路**(托盘菜单里的「退出」)。
//
// ## 为什么只有 Windows
//
// - **macOS**:Dock 就是这个角色,关窗本来就不退出,再加一个菜单栏图标是多余的;
// - **Linux**:没有托盘实现(缺 StatusNotifier / libappindicator)时 `new Tray()` 可能抛,
//   更糟的是**建出来却不显示** —— 那时窗口藏了、图标看不见、`window-all-closed` 又因为
//   「托盘在」而不退,应用就成了用户找不回也关不掉的幽灵进程。而且插件那条路本来就
//   只支持 win32 / darwin(`collection/index.ts` 的平台闸门),Linux 上加托盘什么也换不来。
//
// 抛出来的那种失败仍然接住:`trayReady()` 为假时 `index.ts` 保持原来的「关窗即退出」。

import { app, Menu, nativeImage, Tray, type BrowserWindow } from "electron";

// Generated from the same approved master as the app and window icons.
import { TRAY_ICON_PNG } from "./brandIcon.generated";

let tray: Tray | null = null;
let quitting = false;
/** 「已经提示过一次『我还在后台』」—— 每次启动只提示一次,不做成唠叨 */
let notified = false;

export function trayReady(): boolean {
  return tray !== null;
}

/** 真的要退出了(托盘菜单的「退出」或系统要求关机):此后关窗不再拦 */
export function markQuitting(): void {
  quitting = true;
}

export function isQuitting(): boolean {
  return quitting;
}

/**
 * 关窗时是「收进托盘」还是「真关」。
 *
 * 抽成纯函数是为了能单测这三件事的组合 —— 它错一次的代价是两种极端之一:
 * 要么点 ✕ 退不出(托盘也没有),要么点 ✕ 就把无人值守杀了。
 */
export function shouldHideOnClose(platform: NodeJS.Platform, ready: boolean, isQuit: boolean): boolean {
  return platform === "win32" && ready && !isQuit;
}

/** 悬停提示 —— 要说的就一件事:关了窗口不等于退出,排期照跑 */
export function trayTooltip(): string {
  return "引力场 Gravity · 在后台运行,到点会自动发布";
}

function showWindow(win: BrowserWindow): void {
  if (win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/**
 * 建托盘。建不起来返回 null(调用方据此保留「关窗即退出」)。
 *
 * Windows 以外直接返 null(理由见文件头)。**重复调用是安全的**:窗口被重建时
 * (macOS 的 activate 路径、或将来某处再 createWindow)先把旧的拆掉,否则托盘会多出
 * 一个图标,而且点它打开的是已经销毁的那个窗口。
 */
export function setupTray(win: BrowserWindow): Tray | null {
  if (process.platform !== "win32") return null;
  destroyTray();
  try {
    const icon = nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_ICON_PNG}`);
    tray = new Tray(icon);
  } catch (error) {
    console.error("[gravity] 托盘创建失败,关闭窗口将直接退出:", error);
    tray = null;
    return null;
  }
  tray.setToolTip(trayTooltip());
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "显示主窗口", click: () => showWindow(win) },
    { type: "separator" },
    // 退出走 markQuitting → app.quit():不置这个标记的话 close 事件又会把窗口藏起来,
    // 表现就是「点了退出没反应」
    { label: "退出引力场 Gravity", click: () => { markQuitting(); app.quit(); } },
  ]));
  // Windows 上双击托盘图标是回到应用的习惯动作;单击也接上,省一次猜
  tray.on("click", () => showWindow(win));
  tray.on("double-click", () => showWindow(win));
  return tray;
}

/**
 * 第一次关窗时说一句「我还在后台」。
 *
 * 这不是装饰:把窗口藏起来而不退出,**是与用户预期相反的行为**,不说清就是耍赖。
 * 气泡是 Windows 专有的 API,且系统可能整体关掉通知气泡 —— 失败不影响功能,吞掉即可。
 */
export function notifyBackgroundOnce(): void {
  if (notified || !tray) return;
  notified = true;
  try {
    tray.displayBalloon?.({
      title: "引力场 Gravity 仍在后台运行",
      content: "到点会自动发布;要完全退出请右键托盘图标 → 退出。",
    });
  } catch { /* 托盘气泡不是所有系统都支持,失败无所谓 */ }
}

export function destroyTray(): void {
  tray?.destroy();
  tray = null;
}
