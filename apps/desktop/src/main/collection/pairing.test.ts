import { beforeEach, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ safeStorage: {
  isEncryptionAvailable: vi.fn(() => true),
  encryptString: vi.fn((text: string) => Buffer.from(`encrypted:${text}`)),
  decryptString: vi.fn((data: Buffer) => data.toString().slice(10)),
} }));
vi.mock("../storage", () => ({ getSetting: vi.fn(), setSetting: vi.fn(), deleteSetting: vi.fn() }));
import { safeStorage } from "electron";
import { deleteSetting, getSetting, setSetting } from "../storage";
import { forgetCollectorPairing, loadCollectorPairing } from "./pairing";

beforeEach(() => { vi.clearAllMocks(); vi.mocked(getSetting).mockReturnValue(null); vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true); });

it("首次生成并加密，重启后复用同一凭据", () => {
  const first = loadCollectorPairing();
  expect(first).toEqual({ code: expect.stringMatching(/^[a-f0-9]{48}$/), persistent: true });
  const [key, stored] = vi.mocked(setSetting).mock.calls[0];
  expect(stored).not.toContain(first.code);
  vi.mocked(getSetting).mockReturnValue(stored);
  expect(loadCollectorPairing()).toEqual(first);
  expect(key).toBe("collector_pairing_v1");
  expect(setSetting).toHaveBeenCalledTimes(1);
});

it("安全存储不可用时不明文落盘，也不承诺长期配对", () => {
  vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
  expect(loadCollectorPairing().persistent).toBe(false);
  expect(setSetting).not.toHaveBeenCalled();
});

it("暂时无法解密时保留原凭据，后续启动可以恢复原配对", () => {
  const original = "a".repeat(48);
  vi.mocked(getSetting).mockReturnValue(Buffer.from(`encrypted:${original}`).toString("base64"));
  vi.mocked(safeStorage.decryptString).mockImplementationOnce(() => { throw new Error("wrong machine"); });
  expect(loadCollectorPairing().persistent).toBe(false);
  expect(setSetting).not.toHaveBeenCalled();
  expect(loadCollectorPairing()).toEqual({code: original, persistent: true});
  expect(setSetting).not.toHaveBeenCalled();
});

it("保存失败时降级本次连接，不阻止客户端启动", () => {
  vi.mocked(setSetting).mockImplementationOnce(() => { throw new Error("disk full"); });
  expect(loadCollectorPairing().persistent).toBe(false);
});

it("忘记这台浏览器会删除长期凭据并生成新码", () => {
  const first = loadCollectorPairing();
  const stored = vi.mocked(setSetting).mock.calls[0][1];
  vi.mocked(getSetting).mockReturnValue(stored);
  expect(loadCollectorPairing()).toEqual(first);

  vi.mocked(deleteSetting).mockImplementation(() => { vi.mocked(getSetting).mockReturnValue(null); });
  const next = forgetCollectorPairing();
  expect(deleteSetting).toHaveBeenCalledWith("collector_pairing_v1");
  expect(next.code).not.toBe(first.code);
  expect(next.persistent).toBe(true);
});

it("忘记后安全存储不可用时只给一次性新码", () => {
  vi.mocked(deleteSetting).mockImplementation(() => {});
  vi.mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false);
  const next = forgetCollectorPairing();
  expect(next.persistent).toBe(false);
  expect(next.code).toMatch(/^[a-f0-9]{48}$/);
});

it("删除旧凭据失败时至少轮换一次性码，不让旧码继续可用", () => {
  vi.mocked(deleteSetting).mockImplementationOnce(() => { throw new Error("keychain denied"); });
  const next = forgetCollectorPairing();
  expect(next.persistent).toBe(false);
  expect(next.code).toMatch(/^[a-f0-9]{48}$/);
  expect(setSetting).not.toHaveBeenCalled();
});
