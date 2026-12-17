// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useWorkshopMemory } from "./useWorkshopMemory";

afterEach(() => { cleanup(); localStorage.clear(); });
it("每个生成入口独立记忆，动态切换键后读取对应任务", () => {
  localStorage.setItem("gravity:workshop:task:image", "image-last");
  localStorage.setItem("gravity:workshop:task:video", "video-last");
  const hook = renderHook(({kind}) => useWorkshopMemory(`task:${kind}`), {initialProps:{kind:"image"}});
  expect(hook.result.current[0]).toBe("image-last");
  hook.rerender({kind:"video"});
  expect(hook.result.current[0]).toBe("video-last");
  act(() => hook.result.current[1]("new-video"));
  hook.rerender({kind:"image"});
  expect(hook.result.current[0]).toBe("image-last");
  expect(localStorage.getItem("gravity:workshop:task:video")).toBe("new-video");
});
it("同一视频任务键的多个入口同步，重新挂载仍恢复最后选择", () => {
  const first = renderHook(() => useWorkshopMemory("task:video"));
  const second = renderHook(() => useWorkshopMemory("task:video"));
  act(() => first.result.current[1]("selected"));
  expect(second.result.current[0]).toBe("selected");
  first.unmount(); second.unmount();
  expect(renderHook(() => useWorkshopMemory("task:video")).result.current[0]).toBe("selected");
});
it("其他窗口更改记忆也更新当前入口", () => {
  const hook = renderHook(() => useWorkshopMemory("task:draft"));
  act(() => { localStorage.setItem("gravity:workshop:task:draft", "other"); window.dispatchEvent(new StorageEvent("storage", {key:"gravity:workshop:task:draft"})); });
  expect(hook.result.current[0]).toBe("other");
});
