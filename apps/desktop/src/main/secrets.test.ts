import { beforeEach, describe, expect, it, vi } from "vitest";

// mock electron 必须放在 import 之前
vi.mock("electron", () => ({
  app: { isPackaged: false },
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: vi.fn((s: string) => Buffer.from(s)),
    decryptString: vi.fn((b: Buffer) => b.toString("utf8")),
  },
}));

vi.mock("./storage", () => ({
  getSetting: vi.fn(),
  setSetting: vi.fn(),
  deleteSetting: vi.fn(),
}));

import { app, safeStorage } from "electron";
import { deleteSetting, getSetting } from "./storage";
import { getDeepseekKey, safeStorageStatus, clearDeepseekKey, retryKeyAccess, keyStatus } from "./secrets";

describe("safeStorage 启动检查(评审 #4 配套)", () => {
  it("available=true 时 required 不影响 → 返回 available=true", () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    delete process.env.GRAVITY_REQUIRE_SAFE_STORAGE;
    expect(safeStorageStatus()).toEqual({ available: true, required: false });
  });

  it("available=true 且 GRAVITY_REQUIRE_SAFE_STORAGE=1 → required=true(不 fail-fast)", () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    process.env.GRAVITY_REQUIRE_SAFE_STORAGE = "1";
    expect(safeStorageStatus()).toEqual({ available: true, required: true });
  });

  it("available=false 且未设置 required env → required=false(dev/mock 兼容)", () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
    delete process.env.GRAVITY_REQUIRE_SAFE_STORAGE;
    expect(safeStorageStatus()).toEqual({ available: false, required: false });
  });

  it("available=false 且 required=1 → required=true(生产模式 fail-fast 触发条件)", () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
    process.env.GRAVITY_REQUIRE_SAFE_STORAGE = "1";
    expect(safeStorageStatus()).toEqual({ available: false, required: true });
  });

  it("GRAVITY_REQUIRE_SAFE_STORAGE 仅认 \"1\",其他值视为 false", () => {
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
    process.env.GRAVITY_REQUIRE_SAFE_STORAGE = "true"; // 不是 "1"
    expect(safeStorageStatus().required).toBe(false);
  });
});

/**
 * 回归:密文解不开时**不能抛**。
 *
 * 实机踩过 —— dev 版(Electron)与打包版(Gravity)的 safeStorage 钥匙串条目不同,
 * 同一份 userData 里旧密文解不开 → getDeepseekKey() 抛 → 调用它的 workbenchState()
 * 把 workbench:reset / workbench:state 整个 IPC 打回 → 界面表现是「新建档案点了没反应」,
 * 完全看不出跟 API Key 有关。
 */
beforeEach(() => { clearDeepseekKey(); vi.mocked(deleteSetting).mockClear(); vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true); });

describe("getDeepseekKey:解密失败自愈(2026-09-17 实机回归)", () => {
  it("解不开时返回 null、保留密文且可显式重试", () => {
    vi.mocked(getSetting).mockReturnValue("enc:QUJD");
    vi.mocked(safeStorage.decryptString).mockImplementationOnce(() => {
      throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
    });
    delete process.env.DEEPSEEK_API_KEY;

    let result: string | null = "unset";
    expect(() => {
      result = getDeepseekKey();
    }).not.toThrow();
    expect(result).toBeNull();
    expect(deleteSetting).not.toHaveBeenCalled();
    expect(keyStatus().accessError).toContain("已保留");
    expect(getDeepseekKey()).toBeNull();
    expect(retryKeyAccess("deepseek").accessError).toBeUndefined();
    expect(getDeepseekKey()).toBe("ABC");
  });

  it("保留密文并回退到环境变量", () => {
    vi.mocked(getSetting).mockReturnValue("enc:QUJD");
    vi.mocked(safeStorage.decryptString).mockImplementationOnce(() => {
      throw new Error("Decryption is not available.");
    });
    process.env.DEEPSEEK_API_KEY = "sk-from-env";

    expect(getDeepseekKey()).toBe("sk-from-env");
    delete process.env.DEEPSEEK_API_KEY;
  });

  it("没有存值时直接用环境变量", () => {
    vi.mocked(getSetting).mockReturnValue(null);
    process.env.DEEPSEEK_API_KEY = "sk-env-only";
    expect(getDeepseekKey()).toBe("sk-env-only");
    delete process.env.DEEPSEEK_API_KEY;
  });
});

describe("BYOK 加密边界", () => {
  it("打包版本无法通过关闭环境开关跳过加密要求", () => {
    const old = app.isPackaged;
    Object.defineProperty(app, "isPackaged", { value: true, configurable: true });
    process.env.GRAVITY_REQUIRE_SAFE_STORAGE = "0";
    try { expect(safeStorageStatus().required).toBe(true); }
    finally { Object.defineProperty(app, "isPackaged", { value: old, configurable: true }); }
  });
  it("拒绝无加密环境落盘", async () => {
    const { setDeepseekKey } = await import("./secrets");
    const { setSetting } = await import("./storage");
    vi.mocked(setSetting).mockClear();
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
    expect(() => setDeepseekKey("test-key")).toThrow("无法保存");
    expect(setSetting).not.toHaveBeenCalled();
  });
  it("旧明文在读取时先升级加密；无安全加密时不返回明文", async () => {
    const { setSetting } = await import("./storage");
    vi.mocked(getSetting).mockReturnValue(`plain:${Buffer.from("legacy-key").toString("base64")}`);
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
    expect(getDeepseekKey()).toBeNull();
    vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true);
    expect(getDeepseekKey()).toBe("legacy-key");
    expect(setSetting).toHaveBeenCalledWith("deepseek_api_key", expect.stringMatching(/^enc:/));
  });
});
