// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ConnectionWizard from "./ConnectionWizard";
import { deriveReadiness, type ReadinessSnapshot } from "./readiness";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const account = { id: "acc", displayName: "我的账号", channel: "xiaohongshu" as const, profileUrl: "https://www.xiaohongshu.com/user/profile/" + "b".repeat(24), autoDisabled: false };
const status = { online: false, publishReady: false, pairCode: "p".repeat(48), pairingPersistent: true, apiMode: true, authenticated: true };
const host = {
  supported: true, hostReady: true, registered: true, extensionDetected: true,
  browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: true, extensionIds: ["c".repeat(32)] }],
};

function readiness(overrides: Partial<ReadinessSnapshot> = {}) {
  return deriveReadiness({
    mode: "publish", channel: "xiaohongshu", status, host, accounts: [account], guideStage: "publish",
    ...overrides,
  });
}

describe("连接向导", () => {
  it("没装插件时先停在安装插件，重新检测后由 readiness 推进", async () => {
    const refresh = vi.fn(async () => {});
    render(<ConnectionWizard
      open
      readiness={readiness({ host: { ...host, registered: false, extensionDetected: false, browsers: [] } })}
      onClose={vi.fn()}
      onRefresh={refresh}
    />);
    expect(screen.getByText(/安装 Gravity 插件/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "我已安装，重新检测" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  it("探测到插件后一键连接浏览器，并刷新准备清单", async () => {
    const registerHost = vi.fn(async () => ({ ok: true }));
    Object.defineProperty(window, "gravity", { configurable: true, value: { collection: { registerHost } } });
    const refresh = vi.fn(async () => {});
    render(<ConnectionWizard
      open
      readiness={readiness({ host: { ...host, registered: false, extensionDetected: true, browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: false, extensionIds: ["c".repeat(32)] }] } })}
      onClose={vi.fn()}
      onRefresh={refresh}
    />);
    fireEvent.click(screen.getByRole("button", { name: "连接浏览器" }));
    await waitFor(() => expect(registerHost).toHaveBeenCalledWith({ force: false }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(screen.getByRole("status").textContent).toContain("是否连通以下方检测步骤为准");
  });

  it("手填扩展 ID 时不依赖浏览器探测结果", async () => {
    const registerHost = vi.fn(async () => ({ ok: true }));
    Object.defineProperty(window, "gravity", { configurable: true, value: { collection: { registerHost } } });
    const refresh = vi.fn(async () => {});
    render(<ConnectionWizard
      open
      readiness={readiness({ host: { ...host, registered: false, extensionDetected: false, browsers: [] } })}
      onClose={vi.fn()}
      onRefresh={refresh}
    />);
    fireEvent.change(screen.getByLabelText("浏览器扩展 ID"), { target: { value: "D".repeat(32) } });
    fireEvent.click(screen.getByRole("button", { name: "用这个插件 ID 连接浏览器" }));
    await waitFor(() => expect(registerHost).toHaveBeenCalledWith({ ids: ["d".repeat(32)], force: false }));
  });

  it("注册冲突要用户明确勾选覆盖，不能静默顶掉别人的注册", async () => {
    const registerHost = vi.fn()
      .mockRejectedValueOnce(new Error("检测到指向其他位置的注册，需要覆盖现有注册"))
      .mockResolvedValueOnce({ ok: true });
    Object.defineProperty(window, "gravity", { configurable: true, value: { collection: { registerHost } } });
    render(<ConnectionWizard
      open
      readiness={readiness({ host: { ...host, registered: false, extensionDetected: true, browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: false, extensionIds: ["c".repeat(32)] }] } })}
      onClose={vi.fn()}
      onRefresh={vi.fn(async () => {})}
    />);
    fireEvent.click(screen.getByRole("button", { name: "连接浏览器" }));
    expect(await screen.findByText("检测到指向其他位置的注册，需要覆盖现有注册")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "覆盖现有的浏览器注册" }));
    fireEvent.click(screen.getByRole("button", { name: "连接浏览器" }));
    await waitFor(() => expect(registerHost).toHaveBeenLastCalledWith({ force: true }));
  });

  it("已连接但插件版本不够时要求更新，而不是让人反复配对", () => {
    render(<ConnectionWizard
      open
      readiness={readiness({ status: { ...status, online: true, publishReady: false } })}
      onClose={vi.fn()}
      onRefresh={vi.fn(async () => {})}
    />);
    expect(screen.getByText(/插件版本还不支持发布/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "重新检测" })).toBeTruthy();
  });

  it("已注册但离线时展示配对码，并说明只会记住一次", () => {
    render(<ConnectionWizard
      open
      readiness={readiness()}
      onClose={vi.fn()}
      onRefresh={vi.fn(async () => {})}
    />);
    expect(screen.getByText("p".repeat(48))).toBeTruthy();
    expect(screen.getByText(/通常只需要填这一次/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "我已填写，重新检测" })).toBeTruthy();
  });

  it("安全存储不可用时明确说本次运行有效，不承诺重启后还记得", () => {
    render(<ConnectionWizard
      open
      readiness={readiness({ status: { ...status, pairingPersistent: false } })}
      onClose={vi.fn()}
      onRefresh={vi.fn(async () => {})}
    />);
    expect(screen.getByText(/只在本次运行有效/)).toBeTruthy();
    expect(screen.queryByText(/这台浏览器会被记住/)).toBeNull();
  });

  it("已记住的浏览器可以在高级设置里忘记，并刷新出新配对码", async () => {
    const forgetPairing = vi.fn(async () => ({}));
    Object.defineProperty(window, "gravity", { configurable: true, value: { collection: { forgetPairing } } });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const refresh = vi.fn(async () => {});
    render(<ConnectionWizard
      open
      readiness={readiness({ status: { ...status, online: true, publishReady: true } })}
      onClose={vi.fn()}
      onRefresh={refresh}
    />);
    expect(screen.getByText(/这台浏览器已记住/)).toBeTruthy();
    fireEvent.click(screen.getByText("连接设置"));
    fireEvent.click(screen.getByRole("button", { name: "忘记这台浏览器" }));
    await waitFor(() => expect(forgetPairing).toHaveBeenCalledOnce());
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(screen.getByRole("status").textContent).toContain("已忘记这台浏览器");
  });

  it("全部就绪后只负责把用户送回原处", () => {
    const close = vi.fn();
    render(<ConnectionWizard
      open
      readiness={readiness({ status: { ...status, online: true, publishReady: true } })}
      onClose={close}
      onRefresh={vi.fn(async () => {})}
    />);
    expect(screen.getByText(/浏览器已连接/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "完成并返回" }));
    expect(close).toHaveBeenCalledOnce();
  });
});

it('从浏览器返回只重新检测，失败保留扩展输入并可重试',async()=>{
 const registerHost=vi.fn();
 Object.defineProperty(window,'gravity',{configurable:true,value:{collection:{registerHost}}});
 const refresh=vi.fn().mockRejectedValueOnce(new Error('连接暂时不可用')).mockResolvedValue(undefined);
 render(<ConnectionWizard open readiness={readiness({host:{...host,registered:false,extensionDetected:false,browsers:[]}})} onClose={vi.fn()} onRefresh={refresh}/>);
 const input=screen.getByLabelText('浏览器扩展 ID');
 fireEvent.change(input,{target:{value:'d'.repeat(32)}});
 fireEvent(window,new Event('focus'));
 await screen.findByText('连接暂时不可用');
 expect((input as HTMLInputElement).value).toBe('d'.repeat(32));
 expect(registerHost).not.toHaveBeenCalled();
 fireEvent(window,new Event('focus'));
 await waitFor(()=>expect(refresh).toHaveBeenCalledTimes(2));
 await waitFor(()=>expect(screen.queryByText('连接暂时不可用')).toBeNull());
});
