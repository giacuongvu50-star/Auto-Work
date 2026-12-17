// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import GlobalDialogHost from "./GlobalDialogHost";
import { alertDialog, confirmDialog } from "@/lib/uiDialog";

afterEach(cleanup);

describe("GlobalDialogHost & uiDialog", () => {
  it("挂载宿主后以非阻塞弹窗承接 confirmDialog，不调用原生 window.confirm", async () => {
    const nativeSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const onOpenChange = vi.fn();
    render(<GlobalDialogHost onOpenChange={onOpenChange} />);

    const p1 = confirmDialog("确定永久删除这条记录？");
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText("确定永久删除这条记录？")).toBeInTheDocument();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    expect(await p1).toBe(true);
    expect(nativeSpy).not.toHaveBeenCalled();

    const p2 = confirmDialog("放弃未保存修改？");
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(await p2).toBe(false);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    nativeSpy.mockRestore();
  });

  it("挂载宿主后 alertDialog 渲染单按钮提示并正常关闭", async () => {
    const nativeSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    render(<GlobalDialogHost />);

    const p = alertDialog("重命名失败：名称重复");
    expect(await screen.findByText("重命名失败：名称重复")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "知道了" }));
    await p;
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(nativeSpy).not.toHaveBeenCalled();
    nativeSpy.mockRestore();
  });
});
