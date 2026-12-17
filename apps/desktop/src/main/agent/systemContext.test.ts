import { describe, expect, it } from "vitest";
import { hasRealProfile } from "./profileGuard";

/**
 * 幽灵 default 档案回归测试。
 *
 * 服务端租户迁移 0002 会给**每个新建 schema** 种一个 `data='{}'` 的 default 档案,
 * 于是全新账号的 /profiles 返回 `{id:"default", kind:"product"}` —— 一个只有
 * id/kind、没有任何业务字段的空壳。
 *
 * 它流进 buildSystemContext 的 product 分支时会读 `profile.problem.slice(0,40)`,
 * 而 problem 是 undefined → TypeError,**新用户发第一条聊天消息即崩**。
 *
 * 服务端那半边由迁移 `0005_drop_phantom_default_profile.sql` 清理。
 *
 * 注意:这里 import 的是 `service.ts` 实际调用的**同一个** `hasRealProfile`,
 * 不是复制一份判定 —— 复制的话,产线判定被改回去时这些用例会沉默通过。
 */
describe("hasRealProfile(幽灵 default 档案回归)", () => {
  it("服务端种下的 default 空壳 → 视同未建档", () => {
    const phantom = { id: "default", kind: "product" } as unknown as Parameters<typeof hasRealProfile>[0];
    expect(hasRealProfile(phantom)).toBe(false);
  });

  it("name 为空串 / 纯空白 → 同样视同未建档", () => {
    for (const name of ["", "   ", "\t\n"]) {
      const p = { id: "x", kind: "product", name } as unknown as Parameters<typeof hasRealProfile>[0];
      expect(hasRealProfile(p), JSON.stringify(name)).toBe(false);
    }
  });

  it("null / undefined → 未建档", () => {
    expect(hasRealProfile(null)).toBe(false);
    expect(hasRealProfile(undefined)).toBe(false);
  });

  it("有名字的真实档案 → 已建档", () => {
    const p = { id: "p1", kind: "product", name: "钳多多" } as unknown as Parameters<typeof hasRealProfile>[0];
    expect(hasRealProfile(p)).toBe(true);
  });

  it("空壳的业务字段确实是 undefined —— 这就是当初崩的原因", () => {
    // 原始 bug:buildSystemContext 走 product 分支执行 profile.problem.slice(0, 40),
    // 而空壳档案的 problem 是 undefined → TypeError: Cannot read properties of undefined。
    // 现在由 hasRealProfile 挡在前面,这里只锁住「空壳确实没有这些字段」这个事实。
    const phantom: Record<string, unknown> = { id: "default", kind: "product" };
    expect(phantom.problem).toBeUndefined();
    expect(phantom.background).toBeUndefined();
    expect(phantom.name).toBeUndefined();
  });
});
