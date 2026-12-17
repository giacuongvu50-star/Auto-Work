import { expect, it } from "vitest";
import { retainJobs, unusedReferenceSnapshots } from "./jobRetention";
it("按档案限制已结束记录，保留可恢复任务和仍在执行的取消任务", () => {
  const done = Array.from({ length: 210 }, (_, i) => ({ profileId: "a", state: "succeeded", updatedAt: i, pages: [] }));
  const active = ["running", "interrupted", "paused", "partial", "failed"].map(state => ({ profileId: "a", state, updatedAt: 0, pages: [] }));
  const pending = { profileId: "a", state: "cancelled", updatedAt: 0, pages: [{ state: "running" }] };
  const other = { profileId: "b", state: "succeeded", updatedAt: 0, pages: [] };
  const { kept, removed } = retainJobs([...done, ...active, pending, other]);
  expect(removed).toHaveLength(10); expect(kept).toHaveLength(207);
  for (const job of [...active, pending, other]) expect(kept).toContain(job);
});
it("共享快照仍有任务引用时不清理", () => {
  const job = (path: string) => ({ profileId: "a", state: "succeeded", updatedAt: 0, pages: [{ state: "succeeded", input: { referenceSnapshot: path } }] });
  expect(unusedReferenceSnapshots([job("shared")], [job("shared"), job("old")])).toEqual(["old"]);
});
