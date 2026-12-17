import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 给每个测试一个独立 userData 目录(避免互相污染)
let tmpDir: string;
let appPath = "";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => appPath),
  },
}));

// storage.ts 用 module-level state(initStorage / getDb / getSetting 等)
// 每个测试需要新模块实例 → beforeEach 用 vi.resetModules() 重置模块缓存
let storage: typeof import("./storage");

beforeEach(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "gravity-storage-"));
  appPath = tmpDir;
  vi.resetModules();
  // 重新 mock electron(vi.resetModules 会清掉 mock)
  vi.doMock("electron", () => ({
    app: {
      getPath: vi.fn(() => appPath),
    },
  }));
  storage = await import("./storage");
});

afterEach(() => {
  // Windows 上 better-sqlite3 句柄可能仍持有文件锁 → rmSync 抛 EPERM。
  // best-effort 清理;失败也无所谓(下次启动会清 tmpdir)
  if (tmpDir && existsSync(tmpDir)) {
    try {
      rmSync(tmpDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 });
    } catch {
      {
        /* ignore lock issues */
      }
    }
  }
  vi.doUnmock("electron");
  vi.doUnmock("./migrations");
});

describe("initStorage", () => {
  it("创建 userData/gravity.db 文件并应用迁移", async () => {
    storage.initStorage();
    const dbFile = join(tmpDir, "gravity.db");
    expect(existsSync(dbFile)).toBe(true);

    const db = storage.getDb();
    const { profiles } = await import("@gravity/core/db");
    const profileRows = db.select().from(profiles).all();
    expect(profileRows.length).toBeGreaterThanOrEqual(1);
    expect(profileRows.find((r) => r.id === "default")).toBeDefined();
  });

  it("initStorage 幂等:再次调用不会重新跑已应用的迁移", () => {
    storage.initStorage();
    expect(storage.getSetting("active_profile_id")).toBe("default");

    expect(() => storage.initStorage()).not.toThrow();
    expect(storage.getSetting("active_profile_id")).toBe("default");
  });

  it("迁移抛错 → close + throw 带 schema 版本信息", async () => {
    vi.resetModules();
    vi.doMock("electron", () => ({
      app: { getPath: vi.fn(() => tmpDir) },
    }));
    vi.doMock("./migrations", () => ({
      MIGRATIONS: ["bogus sql that throws"],
    }));

    const s2 = await import("./storage");
    expect(() => s2.initStorage()).toThrow(/迁移失败/);
  });

  it("迁移失败后 getDb 仍 throw(模块级 db = null)", async () => {
    vi.resetModules();
    vi.doMock("electron", () => ({
      app: { getPath: vi.fn(() => tmpDir) },
    }));
    vi.doMock("./migrations", () => ({
      MIGRATIONS: ["bogus sql that throws"],
    }));

    const s2 = await import("./storage");
    expect(() => s2.initStorage()).toThrow(/迁移失败/);
    // catch 后 db 应为 null → getDb 抛
    expect(() => s2.getDb()).toThrow(/未初始化/);
  });
});

describe("getDb / getSetting / setSetting / deleteSetting", () => {
  it("init 之前调 getDb → throw", () => {
    expect(() => storage.getDb()).toThrow(/未初始化/);
  });

  it("init 之前调 getSetting / setSetting / deleteSetting → throw", () => {
    expect(() => storage.getSetting("k")).toThrow(/未初始化/);
    expect(() => storage.setSetting("k", "v")).toThrow(/未初始化/);
    expect(() => storage.deleteSetting("k")).toThrow(/未初始化/);
  });

  it("getSetting:不存在的 key → null", () => {
    storage.initStorage();
    expect(storage.getSetting("ghost")).toBeNull();
  });

  it("getSetting:存在的 key → 值", () => {
    storage.initStorage();
    storage.setSetting("foo", "bar");
    expect(storage.getSetting("foo")).toBe("bar");
  });

  it("setSetting:UPSERT(同 key 多次写 → 取最后一次)", () => {
    storage.initStorage();
    storage.setSetting("k", "v1");
    storage.setSetting("k", "v2");
    storage.setSetting("k", "v3");
    expect(storage.getSetting("k")).toBe("v3");
  });

  it("setSetting:不同 key 互不影响", () => {
    storage.initStorage();
    storage.setSetting("a", "1");
    storage.setSetting("b", "2");
    expect(storage.getSetting("a")).toBe("1");
    expect(storage.getSetting("b")).toBe("2");
  });

  it("deleteSetting:真删(getSetting → null)", () => {
    storage.initStorage();
    storage.setSetting("to-delete", "value");
    expect(storage.getSetting("to-delete")).toBe("value");
    storage.deleteSetting("to-delete");
    expect(storage.getSetting("to-delete")).toBeNull();
  });

  it("deleteSetting:不存在的 key(无操作,不抛错)", () => {
    storage.initStorage();
    expect(() => storage.deleteSetting("ghost")).not.toThrow();
  });
});

describe("storage 与 schema 集成场景", () => {
  it("init 之后用 Drizzle getDb 能查到 v2 插的 default 档案", async () => {
    storage.initStorage();
    const db = storage.getDb();
    const { profiles } = await import("@gravity/core/db");
    const rows = db.select().from(profiles).all();
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe("default");
    expect(rows[0].kind).toBe("product");
  });

  it("setSetting + getSetting 持久化到 SQLite settings 表", () => {
    storage.initStorage();
    storage.setSetting("api_key", "sk-test-123");
    storage.setSetting("active_line", "personal");

    expect(storage.getSetting("api_key")).toBe("sk-test-123");
    expect(storage.getSetting("active_line")).toBe("personal");
  });
});