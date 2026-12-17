import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import type { ScryptOptions } from "node:crypto";

/**
 * 密码哈希:scrypt + 随机盐(零外部依赖)。
 * 存储格式:`scrypt:N:r:p:saltHex:keyHex`。
 */

/** promisify 的 scrypt 类型只覆盖 3 参重载,这里手动包装以支持 options(N/r/p) */
function scryptAsync(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;
const SALT_LEN = 16;

/** 邮箱格式(与客户端 emailRule / 主进程 auth.ts 保持一致) */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 密码规则(与客户端 apps/desktop 的 passwordRule 保持一致):至少 8 位,且同时含字母与数字。
 *  客户端只是提前反馈,这里才是权威 —— 直接打接口同样会被挡。 */
export function passwordRuleError(password: string): string | null {
  if (password.length < 8) return "密码至少 8 位字符";
  if (!/[a-zA-Z]/.test(password)) return "密码须包含字母";
  if (!/\d/.test(password)) return "密码须包含数字";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LEN);
  const key = await scryptAsync(password, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${salt.toString("hex")}:${key.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(":");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltHex, keyHex] = parts;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(keyHex, "hex");
  const actual = await scryptAsync(password, salt, expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(actual, expected);
}
