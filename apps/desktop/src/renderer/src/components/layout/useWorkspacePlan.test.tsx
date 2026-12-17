// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWorkspacePlan } from "./useWorkspacePlan";

let get: ReturnType<typeof vi.fn>;
let chatEvent: (event: { type: string }) => void;
let planEvent: () => void;
let offChat: ReturnType<typeof vi.fn>;
let offPlan: ReturnType<typeof vi.fn>;
const bundle = { plan: { id: "plan-a" }, tasks: [{ id: "task-a", status: "review" }] };

beforeEach(() => {
  get = vi.fn().mockResolvedValue(bundle);
  offChat = vi.fn(); offPlan = vi.fn();
  Object.defineProperty(window, "gravity", { configurable: true, value: {
    plan: { get, onEvent: (fn: typeof planEvent) => { planEvent = fn; return offPlan; } },
    chat: { onEvent: (fn: typeof chatEvent) => { chatEvent = fn; return offChat; } },
  } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("waits for the workspace to load before reading its tasks", async () => {
  const { result, rerender } = renderHook(({ id }) => useWorkspacePlan(id), { initialProps: { id: undefined as string | undefined } });
  expect(get).not.toHaveBeenCalled();
  rerender({ id: "profile-a" });
  await waitFor(() => expect(result.current).toEqual(bundle));
});

it("refreshes on a new conversation even when no plan event was emitted", async () => {
  get.mockResolvedValueOnce(null);
  const { result } = renderHook(() => useWorkspacePlan("profile-a"));
  await act(async () => {});
  expect(result.current).toBeNull();
  act(() => chatEvent({ type: "state-changed" }));
  await waitFor(() => expect(result.current).toEqual(bundle));
  act(() => chatEvent({ type: "token" }));
  expect(get).toHaveBeenCalledTimes(2);
});

it("updates counts after task changes", async () => {
  const { result } = renderHook(() => useWorkspacePlan("profile-a"));
  await waitFor(() => expect(result.current).toEqual(bundle));
  const updated = { ...bundle, tasks: [{ id: "task-a", status: "ready" }] };
  get.mockResolvedValue(updated);
  act(() => planEvent());
  await waitFor(() => expect(result.current).toEqual(updated));
});

it("clears the old workspace immediately and ignores its late response", async () => {
  let resolveOld!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
  const { result, rerender } = renderHook(({ id }) => useWorkspacePlan(id), { initialProps: { id: "profile-a" } });
  const next = { plan: { id: "plan-b" }, tasks: [] };
  get.mockResolvedValue(next);
  rerender({ id: "profile-b" });
  expect(result.current).toBeNull();
  await waitFor(() => expect(result.current).toEqual(next));
  await act(async () => resolveOld(bundle));
  expect(result.current).toEqual(next);
  expect(offChat).toHaveBeenCalledTimes(1);
  expect(offPlan).toHaveBeenCalledTimes(1);
});

it("ignores a stale request when a newer task refresh has finished", async () => {
  let resolveOld!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
  const { result } = renderHook(() => useWorkspacePlan("profile-a"));
  act(() => planEvent());
  await waitFor(() => expect(result.current).toEqual(bundle));
  await act(async () => resolveOld(null));
  expect(result.current).toEqual(bundle);
});

it("handles a read failure and recovers on the next conversation event", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  get.mockRejectedValueOnce(new Error("offline"));
  const { result } = renderHook(() => useWorkspacePlan("profile-a"));
  await act(async () => {});
  expect(result.current).toBeNull();
  act(() => chatEvent({ type: "state-changed" }));
  await waitFor(() => expect(result.current).toEqual(bundle));
});
