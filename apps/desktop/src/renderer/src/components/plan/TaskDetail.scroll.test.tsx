// @vitest-environment jsdom
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import TaskDetail from "./TaskDetail";
import { useWorkspaceScroll } from "../workbench/useWorkspaceScroll";

vi.mock("@/components/content/workspace/conversation/AssistedCreativePanel",()=>({default:()=> <div data-work-location="nested:media">Creative conversation</div>}));
vi.mock("@/components/content/video/studio/StudioPanel", () => ({ default: () => <div data-work-location="nested:media">Image studio</div> }));
vi.mock("@/components/publish/ExtensionPublishPanel", () => ({ ExtensionPublishPanel: () => <div>Publish panel</div> }));
afterEach(() => { cleanup(); localStorage.clear(); });

const task = { id: "scroll-task", planId: "plan", contentId: "content", channel: "xiaohongshu", format: "note", status: "ready", topic: "Topic", angle: "Stable angle", goal: "Stable goal", date: "2026-10-16" };
function View() {
  const ref = useRef<HTMLDivElement>(null);
  useWorkspaceScroll(ref, "profile:calendar");
  return <div ref={ref} data-testid="scroll-root"><TaskDetail task={task as never} onClose={() => {}} onChanged={() => {}} /></div>;
}

it("keeps the viewport and task heading stable across copy, media and publish steps", async () => {
  const content = { id: "content", channel: "xiaohongshu", variants: [{ id: "variant", title: "Title", body: "Body", hashtags: [] }], usedAssetIds: [] };
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    content: { get: async () => content },
    plan: { get: async () => ({ tasks: [task] }), onEvent: () => () => {} },
    workbench: { state: async () => ({ profile: null }) },
    publish: { listForTask: async () => [] },
  } });
  // Existing per-stage positions must not pull the viewport away from the clicked tabs.
  localStorage.setItem("gravity:scroll:profile:calendar:scroll-task::media:main", "900");
  localStorage.setItem("gravity:scroll:profile:calendar:scroll-task::publish:main", "600");
  render(<View />);
  await screen.findByText("Title");
  const root = screen.getByTestId("scroll-root");
  Object.defineProperty(root, "scrollHeight", { configurable: true, value: 2000 });
  Object.defineProperty(root, "clientHeight", { configurable: true, value: 700 });
  fireEvent.wheel(root);
  root.scrollTop = 100;
  fireEvent.scroll(root);
  for (const label of ["配图", "发布", "文案", "发布", "配图", "文案"]) {
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: label })); });
    expect(root.scrollTop).toBe(100);
    expect(screen.getByText("切入角度:Stable angle")).toBeTruthy();
    expect(screen.getByText("目标:Stable goal")).toBeTruthy();
  }
  // Leaving and reopening the task still restores its position.
  cleanup();
  render(<View />);
  await waitFor(() => expect(screen.getByTestId("scroll-root").scrollTop).toBe(100));
});
