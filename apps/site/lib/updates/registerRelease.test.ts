import { afterEach, beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ rows: [] as unknown[], inspected: { filePath: "/var/gravity/releases/1.2.3/win/setup.exe", sizeBytes: 50, sha512: "abc" }, insert: vi.fn(), update: vi.fn(), locked: false, tail: Promise.resolve() }));
vi.mock("./packageFile", () => ({ inspectPackageFile: async () => state.inspected }));
vi.mock("@/lib/db/client", () => ({ getDb: () => ({ transaction: async (fn: (db: unknown) => unknown) => {
  let unlock: (() => void) | undefined;
  let ownsLock = false;
  const db = {
    execute: async () => {
      const previous = state.tail;
      state.tail = new Promise<void>(resolve => { unlock = resolve; });
      await previous;
      ownsLock = true;
    },
    select: () => {
      expect(ownsLock).toBe(true);
      return { from: () => ({ where: () => ({ limit: async () => state.rows }) }) };
    },
    insert: () => ({ values: state.insert }), update: state.update,
  };
  try { return await fn(db); } finally { unlock?.(); }
} }) }));
import { registerRelease } from "./repo";
const input = { version: "1.2.3", platform: "win", arch: "x64", filename: "setup.exe", filePath: "/var/gravity/releases/1.2.3/win/setup.exe" };
beforeEach(() => { state.rows = []; state.tail = Promise.resolve(); state.insert.mockReset(); state.update.mockClear(); vi.stubEnv("UPDATE_RELEASES_DIR", "/var/gravity/releases"); });
it("idempotent retries leave the existing artifact unchanged", async () => {
  state.rows = [{ id: "r", ...state.inspected, channel: "latest" }];
  expect(await registerRelease(input)).toMatchObject({ ok: true, id: "r" });
  expect(state.update).not.toHaveBeenCalled(); expect(state.insert).not.toHaveBeenCalled();
});
it("cannot replace registered bytes or channel", async () => {
  state.rows = [{ id: "r", ...state.inspected, sha512: "old", channel: "latest" }];
  expect(await registerRelease(input)).toMatchObject({ ok: false });
  state.rows = [{ id: "r", ...state.inspected, channel: "beta" }];
  expect(await registerRelease(input)).toMatchObject({ ok: false });
  expect(state.update).not.toHaveBeenCalled();
});

afterEach(() => vi.unstubAllEnvs());

it("新登记及重试使用同一条记录，且读取前已取得事务锁", async () => {
  state.insert.mockImplementation(async row => { state.rows.push(row); });
  const first = await registerRelease(input);
  const retry = await registerRelease(input);
  expect(first.ok).toBe(true);
  expect(retry).toEqual(first);
  expect(state.insert).toHaveBeenCalledTimes(1);
});

it("并发登记同一包体只插入一次并返回相同记录", async () => {
  state.insert.mockImplementation(async row => { await Promise.resolve(); state.rows.push(row); });
  const results = await Promise.all([registerRelease(input), registerRelease(input), registerRelease(input)]);
  expect(results.every(result => result.ok)).toBe(true);
  expect(results[0]).toEqual(results[1]);
  expect(results[1]).toEqual(results[2]);
  expect(state.insert).toHaveBeenCalledTimes(1);
});
