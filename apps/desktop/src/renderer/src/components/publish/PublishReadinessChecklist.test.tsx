// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import PublishReadinessChecklist from "./PublishReadinessChecklist";
import { deriveReadiness, type ReadinessSnapshot } from "./readiness";

afterEach(cleanup);

const account = { id: "acc", displayName: "我的账号", channel: "xiaohongshu" as const, profileUrl: "https://www.xiaohongshu.com/user/profile/" + "b".repeat(24), autoDisabled: false };
const status = { online: false, publishReady: false, pairCode: "p".repeat(48), apiMode: true, authenticated: true };
const host = {
  supported: true, hostReady: true, registered: true, extensionDetected: true,
  browsers: [{ browser: "chrome", label: "Chrome", installed: true, registered: true, extensionIds: ["c".repeat(32)] }],
};
const snapshot: ReadinessSnapshot = {
  mode: "publish", channel: "xiaohongshu", status, host, accounts: [account], guideStage: "publish",
};

describe("发布准备清单", () => {
  it("未就绪时只给当前缺项一个主按钮", () => {
    const open = vi.fn();
    render(<PublishReadinessChecklist readiness={deriveReadiness(snapshot)} onOpenWizard={open} />);
    expect(screen.getByRole("status").textContent).toContain("还差");
    const primary = screen.getByRole("button", { name: "连接并准备发布" });
    expect(screen.getAllByRole("button")).toHaveLength(1);
    expect(screen.getByText("浏览器").closest("li")?.getAttribute("aria-current")).toBe("step");
    fireEvent.click(primary);
    expect(open).toHaveBeenCalledOnce();
  });

  it("全部就绪后不再造第二个主行动", () => {
    render(<PublishReadinessChecklist
      readiness={deriveReadiness({ ...snapshot, status: { ...status, online: true, publishReady: true } })}
      onOpenWizard={vi.fn()}
    />);
    expect(screen.getByRole("status").textContent).toBe("已就绪");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("准备已就绪，继续用下方按钮。")).toBeTruthy();
  });

  it("文案待审核时把用户送去审核，而不是去连接浏览器", () => {
    const fix = vi.fn();
    const open = vi.fn();
    render(<PublishReadinessChecklist
      readiness={deriveReadiness({ ...snapshot, guideStage: "review" })}
      onOpenWizard={open}
      onFixContent={fix}
    />);
    fireEvent.click(screen.getByRole("button", { name: "去审核文案" }));
    expect(fix).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
  });

  it("浏览器没登录时唯一主按钮打开登录页", () => {
    const login = vi.fn();
    const readiness = deriveReadiness({ ...snapshot, status: { ...status, online: true, publishReady: true }, login: { known: true, loggedIn: false } });
    render(<PublishReadinessChecklist readiness={readiness} onOpenLogin={login} />);
    fireEvent.click(screen.getByRole("button", { name: "打开登录页" }));
    expect(login).toHaveBeenCalledOnce();
  });

  it("连接状态读不到时只提示重试，不假装已连接或已发布", () => {
    const retry = vi.fn();
    const readiness = deriveReadiness({ ...snapshot, status: null, error: "暂时读不到浏览器连接状态" });
    render(<PublishReadinessChecklist readiness={readiness} onRetry={retry} />);
    expect(screen.getByRole("alert").textContent).toContain("暂时读不到");
    expect(screen.queryByText("已就绪")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重新检查" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("读取已就绪但浏览器没开时，仍保留检查连接入口", () => {
    const open = vi.fn();
    const readiness = deriveReadiness({
      mode: "collect", channel: "xiaohongshu", status: { ...status, online: false }, host,
      accounts: [account], accountId: "acc", accountProfileValid: true,
      work: { ready: true, detail: "已发布：这篇作品" },
    });
    render(<PublishReadinessChecklist readiness={readiness} onOpenWizard={open} />);
    expect(screen.getByText(/点击下方会尝试连接浏览器/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "检查浏览器连接" }));
    expect(open).toHaveBeenCalledOnce();
  });

  it("读取时没选作品就只提示选择作品", () => {
    const fix = vi.fn();
    const readiness = deriveReadiness({
      mode: "collect", channel: "xiaohongshu", status: { ...status, online: true }, host,
      accounts: [account], accountId: "acc", accountProfileValid: true,
      work: { ready: false, detail: "请选择要读取的作品" },
    });
    render(<PublishReadinessChecklist readiness={readiness} onFixWork={fix} />);
    expect(screen.getByText("读取前准备")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "选择作品" }));
    expect(fix).toHaveBeenCalledOnce();
  });
});
