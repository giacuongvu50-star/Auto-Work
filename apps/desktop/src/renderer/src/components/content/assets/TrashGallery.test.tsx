// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import TrashGallery from "./TrashGallery";

const asset = (id: string) => ({ id, kind: "real", type: "screenshot", title: `${id} 完整图片名称.JPG`, filePath: `/tmp/${id}.jpg`, tags: [], createdAt: Date.now(), deletedAt: Date.now() - 4 * 86_400_000 });
function setup() {
  const assets = { trash: vi.fn().mockResolvedValue([asset("a"), asset("b")]), restore: vi.fn().mockResolvedValue([]), purge: vi.fn().mockResolvedValue([]) };
  (window as unknown as { gravity: unknown }).gravity = { assets };
  return assets;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("回收站相册", () => {
  it("点缩略图才显示完整名称和操作，Escape 返回相册", async () => {
    setup(); render(<TrashGallery />);
    const tile = await screen.findByRole("button", { name: "预览 a 完整图片名称.JPG" });
    expect(screen.queryByText("a 完整图片名称.JPG")).toBeNull();
    expect(within(tile).getByText("11天")).toBeInTheDocument();
    fireEvent.click(tile);
    const dialog = screen.getByRole("dialog", { name: "a 完整图片名称.JPG" });
    expect(within(dialog).getByRole("heading")).toHaveTextContent("a 完整图片名称.JPG");
    expect(within(dialog).getByRole("img")).toHaveAttribute("src", "file:///tmp/a.jpg");
    fireEvent.click(within(dialog).getByRole("img"));
    expect(dialog).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("选择模式点击图片只勾选，恢复所选后更新数量", async () => {
    const api = setup(); const count = vi.fn(); render(<TrashGallery onCount={count} />);
    await screen.findByText("2 个项目");
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.click(screen.getByRole("button", { name: "选择 a 完整图片名称.JPG" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "恢复所选" }));
    await screen.findByText("已恢复 1 项素材。");
    expect(api.restore).toHaveBeenCalledExactlyOnceWith("a");
    expect(count).toHaveBeenLastCalledWith(1);
  });
  it("取消永久删除不会调用接口，确认后才删除并关闭预览", async () => {
    const api = setup(); const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<TrashGallery />);
    fireEvent.click(await screen.findByRole("button", { name: "预览 a 完整图片名称.JPG" }));
    fireEvent.click(screen.getByRole("button", { name: "永久删除" }));
    expect(api.purge).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "永久删除" }));
    await screen.findByText("已永久删除 1 项素材。");
    expect(api.purge).toHaveBeenCalledExactlyOnceWith("a");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("部分恢复失败时保留失败项并允许重试", async () => {
    const api = setup(); api.restore.mockRejectedValueOnce(new Error("暂时离线"));
    render(<TrashGallery />); await screen.findByText("2 个项目");
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "全选当前结果" }));
    fireEvent.click(screen.getByRole("button", { name: "恢复所选" }));
    await screen.findByText("已恢复 1 项素材。");
    expect(screen.getByRole("alert")).toHaveTextContent("暂时离线");
    expect(screen.getByRole("button", { name: "选择 a 完整图片名称.JPG" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "恢复所选" }));
    await screen.findByText("回收站是空的。");
  });
  it("搜索只展示匹配素材，改变搜索清除旧选择", async () => {
    setup(); const { rerender } = render(<TrashGallery />); await screen.findByText("2 个项目");
    fireEvent.click(screen.getByRole("button", { name: "选择" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "全选当前结果" }));
    rerender(<TrashGallery query="b 完整" />);
    expect(screen.getByText("已选 0 项")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "选择 a 完整图片名称.JPG" })).toBeNull();
    expect(screen.getByRole("button", { name: "选择 b 完整图片名称.JPG" })).toBeInTheDocument();
  });
  it("读取失败可重试，坏图仍可打开详情恢复", async () => {
    const api = setup(); api.trash.mockRejectedValueOnce(new Error("读取失败"));
    render(<TrashGallery />);
    fireEvent.click(await screen.findByRole("button", { name: "重新读取" }));
    const tile = await screen.findByRole("button", { name: "预览 a 完整图片名称.JPG" });
    fireEvent.error(within(tile).getByRole("img"));
    expect(within(tile).getByText("图片无法预览")).toBeInTheDocument();
    fireEvent.click(tile);
    fireEvent.click(screen.getByRole("button", { name: "恢复" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.restore).toHaveBeenCalledExactlyOnceWith("a");
  });
});
