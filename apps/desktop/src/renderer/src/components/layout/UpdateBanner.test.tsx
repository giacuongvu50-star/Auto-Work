// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import UpdateBanner from "./UpdateBanner";

afterEach(cleanup);

it("收到新版本事件后展示更新横幅、下载进度与重启安装提示，并支持关闭", async () => {
  let onAvailable: ((p: { version: string; currentVersion: string }) => void) | undefined;
  let onProgress: ((p: { percent: number }) => void) | undefined;
  let onDownloaded: ((p: { version: string }) => void) | undefined;
  const downloadAndInstall = vi.fn(async () => ({ ok: true }));

  Object.defineProperty(window, "gravity", {
    configurable: true,
    value: {
      autoUpdate: {
        onUpdateAvailable: (cb: (p: { version: string; currentVersion: string }) => void) => {
          onAvailable = cb;
          return () => {};
        },
        onDownloadProgress: (cb: (p: { percent: number }) => void) => {
          onProgress = cb;
          return () => {};
        },
        onUpdateDownloaded: (cb: (p: { version: string }) => void) => {
          onDownloaded = cb;
          return () => {};
        },
        onError: () => () => {},
        downloadAndInstall,
      },
    },
  });

  const { container } = render(<UpdateBanner />);
  expect(container.firstChild).toBeNull();

  await act(async () => {
    onAvailable?.({ version: "0.3.0", currentVersion: "0.2.1" });
  });
  expect(screen.getByText("发现引力场新版本 v0.3.0")).toBeInTheDocument();
  expect(screen.getByText("当前 v0.2.1")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "立即下载并升级" }));
  expect(downloadAndInstall).toHaveBeenCalledTimes(1);

  await act(async () => {
    onProgress?.({ percent: 62.4 });
  });
  expect(screen.getByText("62%")).toBeInTheDocument();

  await act(async () => {
    onDownloaded?.({ version: "0.3.0" });
  });
  expect(screen.getByText("新版本 v0.3.0 已下载完成，即将重启安装")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "稍后提醒更新" }));
  expect(screen.queryByTestId("auto-update-banner")).not.toBeInTheDocument();
});
