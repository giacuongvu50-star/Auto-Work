import { BrowserWindow } from "electron";

/** 向所有渲染窗口广播事件 */
export function emitToRenderer(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload);
  }
}
