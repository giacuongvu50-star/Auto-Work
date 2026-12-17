import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ setupPg: vi.fn(), teardownPg: vi.fn(), isPgAvailable: vi.fn() }));
vi.mock("./setup", () => mocks);
import { setup } from "./setup.global";

beforeEach(() => {
  vi.stubEnv("GRAVITY_TEST_PG_URL", "");
  mocks.setupPg.mockReset();
  mocks.isPgAvailable.mockReturnValue(false);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("显式指定数据库时，护栏和连接失败直接终止测试", async () => {
  vi.stubEnv("GRAVITY_TEST_PG_URL", "postgresql://localhost/not_a_test_database");
  const error = new Error("拒绝在非测试库上重建");
  mocks.setupPg.mockRejectedValue(error);
  await expect(setup()).rejects.toBe(error);
});

it("数据库已启动但迁移失败时不继续运行测试", async () => {
  mocks.isPgAvailable.mockReturnValue(true);
  mocks.setupPg.mockRejectedValue(new Error("迁移失败"));
  await expect(setup()).rejects.toThrow("迁移失败");
});

it("未指定数据库且 Docker 不可用时保留纯单元测试降级", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  mocks.setupPg.mockRejectedValue(new Error("Docker 不可用"));
  await expect(setup()).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalled();
});
