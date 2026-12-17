// 引力场 Gravity · 媒体账号本地凭据落盘(评审 #177)
//
// §3.10 数据例外:cookie / token 等敏感凭据**不镜像服务端**,仅落客户端
// userData/accounts/<accountId>/。路径 sandbox + 文件 0600。
//
// 路径设计:
//   userData/accounts/<accountId>/
//     ├── cookies.json        # 系统 safeStorage 加密的 Cookie 数组
//     └── chromium-profile/ # playwright-core launchPersistentContext 接管的用户 Chrome 目录
//
// `chromium-profile/` 是 playwright-core 自带的「接管用户 Chrome 登录态」入口:
// chromium.launchPersistentContext(userDataDir, { headless: false }) 在该目录
// 持久化 chromium 的所有内部状态(IndexedDB / Service Worker / 缓存),
// 二次启动直接复用 —— 不需要重新扫 cookie.json(那是 cookie 专用)。
//
// 注意:chromium-profile/ 目录是 chromium 自己管理的(大量二进制),
// 备份/迁移时**不要**直接序列化;cookies.json 现为系统加密信封，不能跨机器直接复制解密。

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, safeStorage } from "electron";

/**
 * 账号目录权限:owner only(0o700)。
 *
 * cookies.json 本身写成 0o600,但目录若是默认的 0o755(0o777 & ~umask 0o022),
 * 同机其他用户仍能进目录读 chromium-profile/ 里的登录态,拿到就能接管平台账号。
 * - 用 0o700 而不是 0o770:0o770 在默认 umask 下落到 0o750,同组用户可读(评审 #284)
 * - mkdirSync 的 mode 只作用于**新建**的目录;修复前建的老目录还是 0o755,
 *   所以每次 ensure 都再 chmodSync 一次把它收紧(chmod 不受 umask 影响)
 * - Windows 上 POSIX mode 基本不起作用,权限靠 NTFS ACL;chmod 在那里是无害的 best-effort
 */
const DIR_MODE = 0o700;

function ensurePrivateDir(dir: string): string {
  mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  chmodSync(dir, DIR_MODE);
  return dir;
}

/** 账号根目录(cookies.json + chromium-profile/ 同级) */
export function ensureAccountDir(accountId: string): string {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(accountId)) throw new Error("非法账号目录标识");
  return ensurePrivateDir(join(app.getPath("userData"), "accounts", accountId));
}

/** 子目录:playwright 接管用 */
export function ensureChromiumProfileDir(accountId: string): string {
  return ensurePrivateDir(join(ensureAccountDir(accountId), "chromium-profile"));
}

/**
 * 保存 cookies(JSON 数组)。文件 0600 仅当前用户可写。
 * 参数 cookies 是 playwright-core `context.cookies()` 返回的 Cookie[];结构:
 *   [{ name, value, domain, path, expires, httpOnly, secure, sameSite }]
 */
export function saveCookies(accountId: string, cookies: unknown): void {
  if (!safeStorage.isEncryptionAvailable() ||
      (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) {
    throw new Error("系统安全存储不可用，无法保存平台登录凭据");
  }
  const file = join(ensureAccountDir(accountId), "cookies.json");
  const encrypted = safeStorage.encryptString(JSON.stringify(cookies)).toString("base64");
  writeFileSync(file, JSON.stringify({ version: 1, encrypted }), { mode: 0o600 });
  chmodSync(file, 0o600); // writeFile 的 mode 不会收紧旧文件权限
}

/** 读取 cookies.json;文件不存在或解析失败返回 null(失败不抛,让上层重新扫码) */
export function loadCookies(accountId: string): unknown | null {
  const file = join(ensureAccountDir(accountId), "cookies.json");
  if (!existsSync(file)) return null;
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (Array.isArray(value)) {
      // 旧明文文件只在成功加密升级后返回，避免继续依赖明文凭据。
      saveCookies(accountId, value);
      return value;
    }
    if (value?.version !== 1 || typeof value.encrypted !== "string") return null;
    return JSON.parse(safeStorage.decryptString(Buffer.from(value.encrypted, "base64")));
  } catch {
    return null;
  }
}

/** 软删账号:删除整个账号目录(cookies.json + chromium-profile/) */
export function deleteAccountDir(accountId: string): void {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(accountId)) throw new Error("非法账号目录标识");
  const dir = join(app.getPath("userData"), "accounts", accountId);
  if (!existsSync(dir)) return;
  rmSync(dir, { recursive: true, force: true });
}
