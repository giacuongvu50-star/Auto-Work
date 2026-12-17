import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ app: { isPackaged: false }, handle: vi.fn() }));
vi.mock("electron", () => ({ app: mocks.app, ipcMain: { handle: mocks.handle } }));
import { assertTrustedSender, secureHandle, trustRenderer, trustedRendererUrl } from "./ipcSecurity";
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); mocks.app.isPackaged = false; });
it("IPC rejects other windows, subframes and navigated documents before the privileged handler", () => {
  vi.stubEnv("ELECTRON_RENDERER_URL", "http://localhost:5173/");
  const mainFrame = { url: "http://localhost:5173/" };
  const sender = { mainFrame, isDestroyed: () => false, once: vi.fn() };
  trustRenderer(sender as any);
  const handler = vi.fn(); secureHandle("test", handler);
  const invoke = mocks.handle.mock.calls[0][1];
  invoke({ sender, senderFrame: mainFrame }); expect(handler).toHaveBeenCalledOnce();
  for (const event of [
    { sender: { ...sender }, senderFrame: mainFrame },
    { sender, senderFrame: { ...mainFrame } },
    { sender, senderFrame: null },
  ]) expect(() => assertTrustedSender(event as any)).toThrow("来源不合法");
  mainFrame.url = "https://attacker.example/";
  expect(() => invoke({ sender, senderFrame: mainFrame })).toThrow();
  expect(handler).toHaveBeenCalledOnce();
});
it("packaged app ignores dev URL and navigation disallows schemes, paths and query changes", () => {
  vi.stubEnv("ELECTRON_RENDERER_URL", "http://localhost:5173/");
  expect(trustedRendererUrl("http://localhost:5173/#settings")).toBe(true);
  for (const url of ["http://localhost:5173/evil", "http://localhost:5173/?evil=1", "javascript:alert(1)", "https://attacker.example/"]) expect(trustedRendererUrl(url)).toBe(false);
  mocks.app.isPackaged = true;
  expect(trustedRendererUrl("http://localhost:5173/")).toBe(false);
});
