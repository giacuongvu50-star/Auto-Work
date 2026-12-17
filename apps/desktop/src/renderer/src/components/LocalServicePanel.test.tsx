// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import LocalServicePanel from "./LocalServicePanel";

const waiting = { supported: true, endpoint: "/tmp/gravity-test/bridge.sock", listening: true, online: false, error: "" };
function install(service = waiting) {
  // 只有本机接口：没有云端配置或登录接口时仍可检测、连接。
  const collection = {
    localService: vi.fn().mockResolvedValue(service),
    connectLocal: vi.fn().mockResolvedValue({ ...service, online: true }),
  };
  Object.defineProperty(window, "gravity", { configurable: true, value: { collection } });
  return collection;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("本地服务自动连接", () => {
  it("未配置云端时仍能识别本机服务，并连接浏览器插件", async () => {
    const api = install();
    render(<LocalServicePanel />);
    await screen.findByText("等待浏览器插件");
    expect(api.connectLocal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "自动连接" }));
    await screen.findByText("已连接");
    expect(api.connectLocal).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("连接失败显示恢复指引，并允许重试", async () => {
    const api = install();
    api.connectLocal.mockRejectedValueOnce(new Error("请安装插件并完成首次配对"));
    render(<LocalServicePanel />);
    await screen.findByText("等待浏览器插件");
    fireEvent.click(screen.getByRole("button", { name: "自动连接" }));
    await screen.findByText("请安装插件并完成首次配对");
    fireEvent.click(screen.getByRole("button", { name: "自动连接" }));
    await screen.findByText("已连接");
    expect(api.connectLocal).toHaveBeenCalledTimes(2);
  });

  it("不支持的平台显示原因并禁止连接", async () => {
    const api = install({ ...waiting, supported: false, listening: false, error: "当前系统暂不支持" });
    render(<LocalServicePanel />);
    await screen.findByText("暂不支持");
    expect(screen.getByRole("button", { name: "自动连接" })).toBeDisabled();
    expect(api.connectLocal).not.toHaveBeenCalled();
  });

  it("检测通信失败会显示错误，离开设置后停止本机轮询", async () => {
    const api = install();
    api.localService.mockRejectedValue(new Error("本机通信不可用"));
    const clear = vi.spyOn(window, "clearInterval");
    const view = render(<LocalServicePanel />);
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("本机通信不可用"));
    clear.mockClear();
    view.unmount();
    expect(clear).toHaveBeenCalledTimes(1);
  });
});
