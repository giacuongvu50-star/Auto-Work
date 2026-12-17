import { afterAll, describe, expect, it, vi } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureAccountDir, ensureChromiumProfileDir, saveCookies, loadCookies, deleteAccountDir } from "./credentials";

/**
 * 账号凭据目录权限(评审 #284 P0):同机其他账户不能读 cookie / chromium-profile。
 *
 * 在真实文件系统上验证,不 mock fs:mode 最终落成多少取决于 umask 和 chmod,
 * 只断言 mkdirSync 收到的参数证明不了实际权限。Windows 的 POSIX mode 不代表真实
 * 访问控制(靠 NTFS ACL),跳过。
 */

const root = mkdtempSync(join(tmpdir(), "gravity-credentials-"));

// vi.mock 会被提升到 import 之前;getPath 只在调用时读 root,那时 root 已经初始化
vi.mock("electron", () => ({
  app: { getPath: () => root },
  safeStorage: { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => "keychain",
    encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() },
}));

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

describe.skipIf(process.platform === "win32")("账号凭据目录权限", () => {


  it("新建的账号目录和 chromium-profile 目录都是 0o700", () => {
    const accountDir = ensureAccountDir("acc-new");
    const profileDir = ensureChromiumProfileDir("acc-new");
    expect(modeOf(accountDir)).toBe(0o700);
    expect(modeOf(profileDir)).toBe(0o700);
  });

  it("修复前已存在的 0o755 老目录会被收紧到 0o700", () => {
    const legacy = join(root, "accounts", "acc-legacy");
    mkdirSync(legacy, { recursive: true });
    chmodSync(legacy, 0o755);
    expect(modeOf(legacy)).toBe(0o755);

    ensureAccountDir("acc-legacy");
    expect(modeOf(legacy)).toBe(0o700);
  });

  it("cookies.json 是 0o600", () => {
    saveCookies("acc-cookie", [{ name: "a", value: "b" }]);
    expect(modeOf(join(root, "accounts", "acc-cookie", "cookies.json"))).toBe(0o600);
  });
});

 describe("Cookie 加密与路径边界", () => {
  it("旧明文文件读取时升级加密并收紧权限", () => {
    const path = join(ensureAccountDir("legacy-cookie"), "cookies.json");
    const cookies = [{ name: "session", value: "private-cookie" }];
    writeFileSync(path, JSON.stringify(cookies), { mode: 0o644 });
    expect(loadCookies("legacy-cookie")).toEqual(cookies);
    expect(readFileSync(path, "utf8")).not.toContain("private-cookie");
    expect(JSON.parse(readFileSync(path, "utf8")).version).toBe(1);
  });
  it("拒绝目录穿越", () => {
    expect(() => ensureAccountDir("../outside")).toThrow();
    expect(() => deleteAccountDir("../outside")).toThrow();
  });
});

afterAll(() => { rmSync(root, { recursive: true, force: true }); });
