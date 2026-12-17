// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import App from "./App";

// 仅替换装饰效果；真实登录表单和会话逻辑继续参与测试。
vi.mock("../../../../../packages/ambient/effects", () => ({ mountAmbient: () => () => {} }));

/**
 * 启动时的「落在哪个界面」。
 *
 * 这块以前没有测试 —— 而它恰好出过一个用户可见的 bug(2026-09-22):服务端停掉后
 * 界面停在**营销欢迎页**上,用户看到的是产品介绍,不知道该往哪走。
 * 这类回归没有编译期信号,只能靠测试钉住。
 */
describe("启动时的会话检查", () => {
  let session: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    session = vi.fn();
    Object.defineProperty(window, "gravity", {
      configurable: true,
      value: { auth: { session } },
    });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("没有会话 → 直接进登录页,不先过营销欢迎页", async () => {
    session.mockResolvedValue({ email: null });
    render(<App />);
    expect(await screen.findByRole("textbox", { name: /邮箱/ })).toBeTruthy();
    // 「特性 / 工作流」是营销页的导航项 —— 出现即说明落错了界面
    expect(screen.queryByText("特性")).toBeNull();
  });

  /**
   * 这条锁的是那个真实 bug。
   *
   * `resolveSession` 在 apiMode 下会拿令牌去**探服务端**,服务端没起就 reject。
   * 兜底以前写的是 `setSurface("welcome")` —— 而同一份代码的注释明写着
   * 「不再先落营销欢迎页,打开软件就是要登录/注册」。出错路径和设计意图自相矛盾。
   */
  it("会话检查失败(服务端不可达)→ 停在登录页,并给重试入口", async () => {
    session.mockRejectedValue(new Error("fetch failed"));
    render(<App />);
    expect(await screen.findByRole("textbox", { name: /邮箱/ })).toBeTruthy();
    expect(screen.queryByText("特性")).toBeNull();
    // 光落在登录页不够 —— 用户得知道为什么、以及怎么再试一次
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
  });
});

it('会话等待期间显示进度，不呈现空白屏',()=>{
 Object.defineProperty(window,'gravity',{configurable:true,value:{auth:{session:()=>new Promise(()=>{})}}});
 const view=render(<App/>);expect(screen.getByRole('status').textContent).toContain('确认登录状态');view.unmount();
});
