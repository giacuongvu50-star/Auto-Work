// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import NativeHostPanel from "./NativeHostPanel";

const ID_A = "a".repeat(32);
const ID_B = "b".repeat(32);

function statusOf(overrides: Record<string, unknown> = {}) {
  return {
    supported: true,
    hostPath: "C:\\app\\resources\\native-host\\gravity-collector.exe",
    hostReady: true,
    manifestPath: "C:\\app\\resources\\native-host\\com.gravity.collector.json",
    allowedIds: [],
    browsers: [
      { browser: "chrome", label: "Chrome", installed: true, extensionIds: [ID_A], registeredPath: "", registered: false },
      { browser: "edge", label: "Edge", installed: false, extensionIds: [], registeredPath: "", registered: false },
    ],
    ...overrides,
  };
}

let hostStatus: ReturnType<typeof vi.fn>;
let registerHost: ReturnType<typeof vi.fn>;
let unregisterHost: ReturnType<typeof vi.fn>;

function mount(status: Record<string, unknown> | null, register?: ReturnType<typeof vi.fn>) {
  hostStatus = vi.fn(async () => status);
  registerHost = register ?? vi.fn(async () => ({ ok: true, ids: [ID_A], browsers: ["chrome"], status: statusOf() }));
  unregisterHost = vi.fn(async () => statusOf());
  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: { collection: { hostStatus, registerHost, unregisterHost } },
  });
  render(<NativeHostPanel />);
}

beforeEach(() => { vi.restoreAllMocks(); });
afterEach(cleanup);

describe("浏览器连接(Windows 宿主注册)", () => {
  it("非 Windows(supported=false)整块不渲染", async () => {
    mount({ supported: false, hostPath: "", hostReady: false, manifestPath: "", allowedIds: [], browsers: [] });
    await waitFor(() => expect(hostStatus).toHaveBeenCalled());
    expect(screen.queryByTestId("native-host-panel")).toBeNull();
  });

  /** 桥没接上时访问 window.gravity 会同步抛 —— 抛穿了整个数据中心会白屏 */
  it("状态读不到时也不炸,只是不显示", async () => {
    Object.defineProperty(window, "gravity", { configurable: true, value: {} });
    render(<NativeHostPanel />);
    await waitFor(() => expect(screen.queryByTestId("native-host-panel")).toBeNull());
  });

  it("探测到插件就能点「连接浏览器」,成功后说清连了哪个浏览器", async () => {
    mount(statusOf());
    const button = await screen.findByRole("button", { name: "连接浏览器" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(registerHost).toHaveBeenCalledWith({ ids: [], force: false }));
    expect(await screen.findByText(/已连接 chrome/)).toBeTruthy();
  });

  it("没探测到插件时按钮停用,手填 ID 之后可用,且 ID 被规范化后传下去", async () => {
    mount(statusOf({ browsers: [{ browser: "chrome", label: "Chrome", installed: true, extensionIds: [], registeredPath: "", registered: false }] }));
    const button = await screen.findByRole("button", { name: "连接浏览器" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
    fireEvent.change(screen.getByLabelText("扩展 ID"), { target: { value: ` ${ID_B.toUpperCase()} ` } });
    await waitFor(() => expect((screen.getByRole("button", { name: "连接浏览器" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "连接浏览器" }));
    await waitFor(() => expect(registerHost).toHaveBeenCalledWith({ ids: [ID_B], force: false }));
  });

  it("宿主文件缺失(打包漏了)时直接说明原因,不让点", async () => {
    mount(statusOf({ hostReady: false }));
    const button = await screen.findByRole("button", { name: "连接浏览器" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByRole("status").textContent).toContain("重新安装 Gravity");
  });

  /** 覆盖别人的注册必须是明确选择:冲突之前界面上根本没有这个开关 */
  it("撞上冲突才出现「覆盖现有注册」,勾上后重试才带 force", async () => {
    const register = vi.fn()
      .mockRejectedValueOnce(new Error("已存在指向其他位置的宿主注册(Chrome:D:\\old\\x.json)。确认要换成当前这份 Gravity,请勾选「覆盖现有注册」后重试"))
      .mockResolvedValueOnce({ ok: true, ids: [ID_A], browsers: ["chrome"], status: statusOf() });
    mount(statusOf(), register);
    expect(screen.queryByLabelText("覆盖现有注册")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "连接浏览器" }));
    expect((await screen.findByRole("alert")).textContent).toContain("已存在指向其他位置的宿主注册");
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "连接浏览器" }));
    await waitFor(() => expect(register).toHaveBeenLastCalledWith({ ids: [], force: true }));
  });

  it("已连接时给的是「重新连接」与「移除连接」", async () => {
    mount(statusOf({
      allowedIds: [ID_A],
      browsers: [{ browser: "chrome", label: "Chrome", installed: true, extensionIds: [ID_A], registeredPath: "C:\\app\\resources\\native-host\\com.gravity.collector.json", registered: true }],
    }));
    expect(await screen.findByRole("button", { name: "重新连接浏览器" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "移除连接" }));
    await waitFor(() => expect(unregisterHost).toHaveBeenCalled());
  });
});
