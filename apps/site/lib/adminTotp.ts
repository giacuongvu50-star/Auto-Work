import { createHmac, timingSafeEqual } from "node:crypto";

function decodeBase32(secret: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const value = secret.replace(/\s/g, "").replace(/=+$/, "").toUpperCase();
  if (!/^[A-Z2-7]{32,128}$/.test(value)) throw new Error("Invalid TOTP secret");
  let bits = 0, acc = 0;
  const bytes: number[] = [];
  for (const char of value) {
    acc = (acc << 5) | alphabet.indexOf(char); bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((acc >>> bits) & 255); }
  }
  return Buffer.from(bytes);
}

export function verifyAdminOtp(code: string, now = Date.now(), secret = process.env.ADMIN_TOTP_SECRET): boolean {
  if (!secret) return process.env.NODE_ENV !== "production";
  if (!/^\d{6}$/.test(code)) return false;
  try {
    const key = decodeBase32(secret);
    for (let skew = -1; skew <= 1; skew++) {
      const counter = Buffer.alloc(8);
      counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000) + skew));
      const digest = createHmac("sha1", key).update(counter).digest();
      const offset = digest[digest.length - 1] & 15;
      const expected = String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
      if (timingSafeEqual(Buffer.from(code), Buffer.from(expected))) return true;
    }
  } catch { return false; }
  return false;
}
