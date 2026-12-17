// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import CollectionPanel from "./CollectionPanel";

const profile = "https://www.xiaohongshu.com/user/profile/" + "b".repeat(24);

beforeEach(() => {
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    accounts: { list: vi.fn(async () => [{ id: "acc", channel: "xiaohongshu", displayName: "我的账号", profileUrl: profile }]) },
    collection: {
      status: vi.fn(async () => ({ state: "idle", message: "", online: false, publishReady: false, pairCode: "p".repeat(48), apiMode: true, authenticated: true })),
      hostStatus: vi.fn(async () => ({
        supported: true, hostReady: true, registered: false, allowedIds: [], manifestPath: "",
        browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: false, extensionIds: ["c".repeat(32)] }],
      })),
      start: vi.fn(), cancel: vi.fn(), retry: vi.fn(), setProfileUrl: vi.fn(), forgetPairing: vi.fn(async () => ({})),
      loginStatus: vi.fn(async () => ({ known: true, loggedIn: true })),
    },
    plan: { get: vi.fn(async () => null) },
  } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("采集面板的读取准备清单", () => {
  it("宿主没注册时先引导连接浏览器，并挡住直接读取", async () => {
    render(<CollectionPanel items={[]} onSaved={vi.fn()} onOpenAccounts={vi.fn()} onOpenSettings={vi.fn()} />);
    const checklist = await screen.findByTestId("publish-readiness");
    expect(within(checklist).getByText("读取前准备")).toBeTruthy();
    expect(within(checklist).getByRole("button", { name: "连接并准备读取" })).toBeTruthy();
    const read = screen.getByRole("button", { name: "读取并保存" }) as HTMLButtonElement;
    expect(read.disabled).toBe(true);
    expect(read.title).toBe("请先完成浏览器连接");

    fireEvent.click(within(checklist).getByRole("button", { name: "连接并准备读取" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "连接浏览器" })).toBeTruthy();
  });

  it("已记住的浏览器可以在高级连接管理里忘记", async () => {
    vi.mocked(window.gravity.collection.status).mockResolvedValue({
      state: "idle", message: "", online: true, publishReady: true, pairCode: "p".repeat(48),
      persistent: true, apiMode: true, authenticated: true,
    } as never);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<CollectionPanel items={[]} onSaved={vi.fn()} />);
    fireEvent.click(await screen.findByText("高级：浏览器连接管理"));
    expect(await screen.findByText(/这台浏览器已记住/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "忘记这台浏览器" }));
    await waitFor(() => expect(window.gravity.collection.forgetPairing).toHaveBeenCalledOnce());
    expect(await screen.findByText(/已忘记这台浏览器/)).toBeTruthy();
  });

  it("浏览器里没登录时挡住读取，并给打开登录页", async () => {
    vi.mocked(window.gravity.collection.status).mockResolvedValue({
      state: "idle", message: "", online: true, publishReady: true, pairCode: "p".repeat(48),
      persistent: true, apiMode: true, authenticated: true,
    } as never);
    vi.mocked(window.gravity.collection.loginStatus).mockResolvedValue({ known: true, loggedIn: false });
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const items = [{ record: { id: "work", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/" + "d".repeat(24) }, task: { topic: "待读取作品" }, latestMetric: null }];
    render(<CollectionPanel items={items as never} onSaved={vi.fn()} />);
    fireEvent.change(await screen.findByRole("combobox", { name: "采集作品" }), { target: { value: "work" } });
    expect(await screen.findByText(/浏览器里还没有登录小红书/)).toBeTruthy();
    const read = screen.getByRole("button", { name: "读取并保存" }) as HTMLButtonElement;
    expect(read.disabled).toBe(true);
    expect(read.title).toBe("请先在浏览器里登录平台账号");
    fireEvent.click(screen.getByRole("button", { name: "打开登录页" }));
    expect(open).toHaveBeenCalled();
    open.mockRestore();
  });

  it("已注册但浏览器没打开时不拦读取，由后台唤起浏览器", async () => {
    vi.mocked(window.gravity.collection.hostStatus).mockResolvedValue({
      supported: true, hostReady: true, registered: true, allowedIds: [], manifestPath: "",
      browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: true, extensionIds: ["c".repeat(32)] }],
    } as never);
    const items = [{ record: { id: "work", channel: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/" + "d".repeat(24) }, task: { topic: "待读取作品" }, latestMetric: null }];
    render(<CollectionPanel items={items as never} onSaved={vi.fn()} />);
    const work = await screen.findByRole("combobox", { name: "采集作品" });
    fireEvent.change(work, { target: { value: "work" } });
    expect(await screen.findByText(/自动打开浏览器/)).toBeTruthy();
    const read = screen.getByRole("button", { name: "读取并保存" }) as HTMLButtonElement;
    expect(read.disabled).toBe(false);
  });
});
