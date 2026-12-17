import { afterEach, expect, it, vi } from "vitest";
import { verifyAdminOtp } from "./adminTotp";
afterEach(() => vi.unstubAllEnvs());
it("validates RFC 6238 SHA1 vector and rejects wrong, expired or malformed codes", () => {
  // RFC 6238 public SHA-1 test vector, for tests only.
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  expect(verifyAdminOtp("287082", 59_000, secret)).toBe(true);
  expect(verifyAdminOtp("287082", 150_000, secret)).toBe(false);
  expect(verifyAdminOtp("287083", 59_000, secret)).toBe(false);
  expect(verifyAdminOtp("287082", 59_000, "bad")).toBe(false);
});
it("production requires configured second factor", () => {
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("ADMIN_TOTP_SECRET", "");
  expect(verifyAdminOtp("123456")).toBe(false);
});
