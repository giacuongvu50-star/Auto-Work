// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import AccountsCenter from "./AccountsCenter";
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function setup(linked = false) {
  let account = { id: "same-id", channel: "zhihu", displayName: "已有知乎", profileUrl: "https://www.zhihu.com/people/shared", linkedToProfile: linked, autoDisabled: false, createdAt: 1 };
  const link = vi.fn(async (_id: string, action: string) => { account = { ...account, linkedToProfile: action !== "unlink" }; });
  const bind = vi.fn(); const purgeCookieDir = vi.fn();
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    accounts: { list: vi.fn(async () => [account]), link, bind, purgeCookieDir },
    publish: { overview: vi.fn(async () => []), subscribe: () => () => {} },
    autoPublish: { get: async () => null },
  } });
  return { link, bind, purgeCookieDir };
}
it("选择已有连接不启动重新绑定，关联后提供默认与解除操作", async () => {
  const api = setup(); render(<AccountsCenter />);
  fireEvent.click(await screen.findByRole("button", { name: "关联到当前档案" }));
  await waitFor(() => expect(api.link).toHaveBeenCalledWith("same-id", "link"));
  expect(await screen.findByRole("button", { name: "设为默认" })).toBeInTheDocument();
  expect(api.bind).not.toHaveBeenCalled();
});
it("解除只调用档案关系接口，不删除登录目录；失败可重试", async () => {
  const api = setup(true); api.link.mockRejectedValueOnce(new Error("还有未完成的发布任务"));
  render(<AccountsCenter />);
  fireEvent.click(await screen.findByRole("button", { name: "解除关联" }));
  expect(await screen.findByText("还有未完成的发布任务")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "解除关联" }));
  expect(await screen.findByRole("button", { name: "关联到当前档案" })).toBeInTheDocument();
  expect(api.purgeCookieDir).not.toHaveBeenCalled();
});
