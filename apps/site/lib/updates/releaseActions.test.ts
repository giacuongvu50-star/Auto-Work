import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ selections: [] as unknown[][], updates: vi.fn(), locked: false }));
vi.mock("@/lib/db/client", () => ({ getDb: () => ({ transaction: async (fn: (db: unknown) => unknown) => fn({
  execute: async () => { state.locked = true; },
  select: () => { expect(state.locked).toBe(true); return { from: () => ({ where: async () => state.selections.shift() ?? [] }) }; },
  update: () => ({ set: (value: unknown) => ({ where: async () => state.updates(value) }) }),
}) }) }));
import { missingReleaseTargets, publishRelease } from "./repo";
const win = { platform: "win", arch: "x64", channel: "latest", status: "active" };
const mac = { platform: "mac", arch: "arm64", channel: "latest", status: "draft" };
beforeEach(() => { state.selections = []; state.updates.mockReset(); state.locked = false; });
it("只有 Mac 新包时保留 Windows 和旧版本，不执行任何状态更新", async () => {
  state.selections = [[mac], [win, mac]];
  expect(await publishRelease("2.0.0", "admin")).toMatchObject({ ok: false, code: "incomplete_release" });
  expect(state.updates).not.toHaveBeenCalled();
});
it("包体齐全才切换版本", async () => {
  state.selections = [[mac, { ...win, status: "draft" }], [win, mac]];
  expect(await publishRelease("2.0.0", "admin")).toMatchObject({ ok: true });
  expect(state.updates).toHaveBeenCalledTimes(2);
});
it("完整性包含架构和渠道，Mac universal 可覆盖已有架构", () => {
  expect(missingReleaseTargets([win], [{ ...win, arch: "arm64" }])).toEqual(["win/x64/latest"]);
  expect(missingReleaseTargets([win], [{ ...win, channel: "beta" }])).toEqual(["win/x64/latest"]);
  expect(missingReleaseTargets([mac, { ...mac, arch: "x64" }], [{ ...mac, arch: "universal" }])).toEqual([]);
});
