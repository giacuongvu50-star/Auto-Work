// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import ChatMemoryPanel from "./ChatMemoryPanel";
import type { ChatMemorySnapshot } from "@gravity/core";
const snapshot: ChatMemorySnapshot = {
  sessionId: "s", createdAt: 1, memory: { enabled: true, revision: 1, archives: [{
    id: "a", createdAt: 20, startAt: 1, endAt: 10, fingerprint: "x", messageIds: ["m"],
    items: [{ category: "observations", text: "《雾天》反响不错", sourceId: "m" }], corrections: [],
  }] }, messages: [{ id: "m", sessionId: "s", role: "user", createdAt: 1, content: "《雾天》反响不错，这是完整原文" }],
};
let memory: ReturnType<typeof vi.fn>, update: ReturnType<typeof vi.fn>, archive: ReturnType<typeof vi.fn>;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  memory = vi.fn(async () => structuredClone(snapshot));
  update = vi.fn(async () => structuredClone(snapshot));
  archive = vi.fn(async () => structuredClone(snapshot));
  Object.defineProperty(window, "gravity", { configurable: true, value: { chat: {
    autoArchive: async () => ({ count: 0 }),
    memory, updateMemory: update, archive, listSessions: async () => [{ id: "s", title: "创作对话" }],
  } } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function open() {
  render(<ChatMemoryPanel sessionId="s" />);
  fireEvent.click(screen.getByRole("button", { name: "聊天记忆与归档" }));
  await screen.findByRole("checkbox");
}
async function selectArchive() {
  const version = await screen.findByText("1 条消息 · 1 个版本");
  fireEvent.click(version.closest("button")!);
}
it("在回收站查看原文，全文搜索，修正保存为新版本", async () => {
  await open();
  fireEvent.change(screen.getByLabelText("搜索聊天归档"), { target: { value: "完整原文" } });
  await selectArchive();
  expect(screen.getByText("《雾天》反响不错，这是完整原文")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("修正简要"), { target: { value: "只是初步观察" } });
  fireEvent.click(screen.getByRole("button", { name: "保存修正" }));
  await waitFor(() => expect(update).toHaveBeenCalledWith("s", { kind: "correct", revision: 1, archiveId: "a", text: "只是初步观察" }));
});
it("删除要明确确认，取消不发送；确认发送带版本号的删除", async () => {
  await open(); await selectArchive();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  fireEvent.click(screen.getByRole("button", { name: "永久删除此归档" }));
  expect(update).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "永久删除此归档" }));
  await waitFor(() => expect(update).toHaveBeenCalledWith("s", { kind: "delete", revision: 1, archiveId: "a" }));
});
it("离线归档只读，禁止整理、修改设置与删除", async () => {
  memory.mockResolvedValue({ ...structuredClone(snapshot), offline: true });
  await open(); await selectArchive();
  expect(screen.getByRole("checkbox")).toBeDisabled();
  expect(screen.getByRole("button", { name: "立即整理" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "永久删除此归档" })).toBeDisabled();
});
