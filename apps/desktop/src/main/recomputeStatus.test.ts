import { afterEach, expect, it, vi } from "vitest";
vi.mock("./events", () => ({ emitToRenderer: vi.fn() }));
import { beginRecompute, getRecomputeStatus, setRecomputeStatus, recomputeSignal, cancelRecompute, finishRecompute } from "./recomputeStatus";
afterEach(() => setRecomputeStatus(null));
it("strategy and plan share a single running slot", () => {
  expect(beginRecompute("plan")).toBe(true);
  expect(beginRecompute("strategy")).toBe(false);
  expect(beginRecompute("plan")).toBe(false);
  expect(getRecomputeStatus()).toEqual({ kind: "plan", status: "running" });
  setRecomputeStatus(null);
  expect(beginRecompute("strategy")).toBe(true);
  expect(beginRecompute("plan")).toBe(false);
});
it("a failed job can be retried without keeping a stale error", () => {
  setRecomputeStatus({ kind: "strategy", status: "error", error: "failed" });
  expect(beginRecompute("strategy")).toBe(true);
  expect(getRecomputeStatus()).toEqual({ kind: "strategy", status: "running" });
});

it("logout aborts old work and late completion cannot clear a newer job", () => {
  beginRecompute("plan"); const old = recomputeSignal();
  cancelRecompute(); expect(old.aborted).toBe(true); expect(getRecomputeStatus()).toBeNull();
  beginRecompute("strategy");
  finishRecompute(old, { kind: "plan", status: "error", error: "late" });
  expect(getRecomputeStatus()).toEqual({ kind: "strategy", status: "running" });
  finishRecompute(recomputeSignal(), null); expect(getRecomputeStatus()).toBeNull();
});
