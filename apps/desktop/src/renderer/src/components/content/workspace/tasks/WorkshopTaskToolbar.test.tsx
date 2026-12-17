// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PlanTask } from "@gravity/core";
import WorkshopTaskToolbar from "./WorkshopTaskToolbar";
afterEach(cleanup);
it.each(["bilibili", "douyin", "xiaohongshu"] as const)("%s 媒体创作入口先选择形式再跳转", channel => {
  const choose = vi.fn(); const choosing = vi.fn();
  render(<WorkshopTaskToolbar tasks={[{ id: "t", channel } as PlanTask]} channel="all" onChannelChange={vi.fn()} label="创作渠道" onChooseCreation={choose} onChoosing={choosing} />);
  fireEvent.click(screen.getByRole("button", { name: channel === "bilibili" ? /B站/ : channel === "xiaohongshu" ? /小红书/ : /抖音/ }));
  expect(choosing).toHaveBeenLastCalledWith(true);
  expect(choose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "图文笔记" }));
  expect(choose).toHaveBeenCalledWith(channel, "note");
  expect(choosing).toHaveBeenLastCalledWith(false);
});
