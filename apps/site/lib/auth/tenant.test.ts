import { describe, expect, it } from "vitest";
import { tenantSchemaName } from "./tenant";

describe("tenantSchemaName(auth/tenant.ts 纯函数)", () => {
  it("UUID 风格 userId → 去横线 + tenant_ 前缀", () => {
    expect(tenantSchemaName("550e8400-e29b-41d4-a716-446655440000")).toBe(
      "tenant_550e8400e29b41d4a716446655440000",
    );
  });
  it("无横线 userId → 原样 + tenant_ 前缀", () => {
    expect(tenantSchemaName("user123")).toBe("tenant_user123");
  });
  it("大小写:不接受大写字母(全小写安全集)", () => {
    expect(() => tenantSchemaName("UserABC")).toThrow(/非法用户 id/);
  });
  it("含特殊字符 → throw", () => {
    expect(() => tenantSchemaName("user'; DROP--")).toThrow(/非法用户 id/);
    expect(() => tenantSchemaName("user with space")).toThrow();
    expect(() => tenantSchemaName("user.with.dots")).toThrow();
    expect(() => tenantSchemaName("user/with/slash")).toThrow();
  });
  it("空字符串 → throw", () => {
    expect(() => tenantSchemaName("")).toThrow();
  });
  it("SQL 注入尝试:含引号或分号 → 拒绝", () => {
    expect(() => tenantSchemaName("user'; DROP TABLE users;--")).toThrow();
    expect(() => tenantSchemaName('user"or"1=1')).toThrow();
  });
  it("全数字 userId 允许", () => {
    expect(tenantSchemaName("123456789")).toBe("tenant_123456789");
  });
});