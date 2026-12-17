import { app, ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const trusted = new Set<WebContents>();
export function trustRenderer(contents: WebContents): void {
  trusted.add(contents);
  contents.once("destroyed", () => trusted.delete(contents));
}
export function configureTrustedRenderer(contents: WebContents): void {
  trustRenderer(contents);
  contents.on("will-navigate", (event, url) => { if (!trustedRendererUrl(url)) event.preventDefault(); });
  contents.on("will-redirect", (event, url) => { if (!trustedRendererUrl(url)) event.preventDefault(); });
  contents.on("will-attach-webview", event => event.preventDefault());
}
export function trustedRendererUrl(raw: string): boolean {
  try {
    const candidate = new URL(raw);
    const expected = new URL(!app.isPackaged && process.env.ELECTRON_RENDERER_URL
      ? process.env.ELECTRON_RENDERER_URL : pathToFileURL(join(__dirname, "../renderer/index.html")).href);
    candidate.hash = ""; expected.hash = "";
    return candidate.href === expected.href;
  } catch { return false; }
}
export function assertTrustedSender(event: IpcMainInvokeEvent): void {
  if (!trusted.has(event.sender) || event.sender.isDestroyed() || !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame || !trustedRendererUrl(event.senderFrame.url)) {
    throw new Error("IPC 调用来源不合法");
  }
}
export function secureHandle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => any): void {
  ipcMain.handle(channel, (event, ...args) => { assertTrustedSender(event); return listener(event, ...args); });
}
