import { afterEach, describe, expect, it, vi } from "vitest";
import { getMigrationPool, isUniqueViolation } from "./client";

describe("isUniqueViolation(client.ts 纯函数)", () => {
  it("PostgreSQL 唯一约束错误码 23505 → true", () => {
    expect(isUniqueViolation({ code: "23505" })).toBe(true);
  });
  it("非 23505 错误码 → false", () => {
    expect(isUniqueViolation({ code: "23502" })).toBe(false); // NOT NULL 违例
    expect(isUniqueViolation({ code: "23503" })).toBe(false); // FK 违例
    expect(isUniqueViolation({ code: "23514" })).toBe(false); // check 违例
  });
  it("非对象(null / undefined / 字符串)→ false", () => {
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation("23505")).toBe(false);
    expect(isUniqueViolation(23505)).toBe(false);
    expect(isUniqueViolation({})).toBe(false);
  });
  it("对象但 code 字段类型不对 → false", () => {
    expect(isUniqueViolation({ code: 23505 })).toBe(false); // number not string
    expect(isUniqueViolation({ code: null })).toBe(false);
    expect(isUniqueViolation({ code: undefined })).toBe(false);
  });
  it("嵌套对象:code 在子属性 → false(只看顶层 code)", () => {
    expect(isUniqueViolation({ error: { code: "23505" } })).toBe(false);
  });
});

afterEach(() => vi.unstubAllEnvs());
it("生产缺少迁移角色时拒绝回退；显式关闭开关也不能绕过", () => {
  vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("MIGRATION_DATABASE_URL", "");
  vi.stubEnv("DB_REQUIRE_SEPARATE_MIGRATIONS", "false");
  expect(() => getMigrationPool()).toThrow("独立的 MIGRATION_DATABASE_URL");
});
