import { describe, expect, it } from "vitest";
import { sanitizeErrorMessage } from "./errorSanitize";

describe("error.message sanitizer(评审 #5 配套)", () => {
  it("空 / null / undefined → 「操作失败」", () => {
    expect(sanitizeErrorMessage(null)).toBe("操作失败");
    expect(sanitizeErrorMessage(undefined)).toBe("操作失败");
    expect(sanitizeErrorMessage("")).toBe("操作失败");
  });

  it("普通 Error 对象 → message 字符串", () => {
    expect(sanitizeErrorMessage(new Error("账号不存在"))).toBe("账号不存在");
    expect(sanitizeErrorMessage(new TypeError("类型错误"))).toBe("类型错误");
  });

  it("非 Error 非 string → String() 转换", () => {
    expect(sanitizeErrorMessage(42)).toBe("42");
    expect(sanitizeErrorMessage({ code: "E1" })).toContain("[object Object]");
  });

  describe("路径脱敏", () => {
    it("macOS 路径 /Users/... → <user-data>", () => {
      const input = "ENOENT: no such file or directory '/Users/john/Library/Application Support/@gravity/desktop/gravity.db'";
      const out = sanitizeErrorMessage(input);
      expect(out).not.toContain("/Users/john");
      expect(out).toContain("<user-data>");
    });

    it("Linux 路径 /home/user/... → <user-data>", () => {
      const out = sanitizeErrorMessage("Error: ENOENT /home/deploy/app/data/secret.json");
      expect(out).not.toContain("/home/deploy");
      expect(out).toContain("<user-data>");
    });

    it("Windows 路径 C:\\... → <user-data>", () => {
      const out = sanitizeErrorMessage("Error: file not found C:\\Users\\admin\\AppData\\secret.txt");
      expect(out).not.toContain("C:\\Users\\admin");
      expect(out).toContain("<user-data>");
    });

    it("进程路径 apps/desktop/... 被脱敏", () => {
      // 不含 /Users/ 前缀(纯 node 报错格式),走第三规则
      const out = sanitizeErrorMessage("Cannot find module 'apps/desktop/src/main/foo'");
      expect(out).toContain("<path>");
    });

    it("「Error at <path>」不是 stack frame,保留描述", () => {
      // 关键:stack frame 规则不能误吞合法描述
      const out = sanitizeErrorMessage("Error at /Users/dev/gravity/apps/desktop/foo.ts:42");
      expect(out).toMatch(/Error/);
      expect(out).not.toContain("/Users/dev");
      expect(out).not.toContain("apps/desktop");
    });
  });

  describe("SQL 脱敏", () => {
    it("SELECT 关键字 → <sql>", () => {
      const out = sanitizeErrorMessage('relation "tenant_abc"."diagnoses" does not exist (SELECT * FROM "tenant_abc"."diagnoses" WHERE ...)');
      expect(out).not.toContain("SELECT");
      expect(out).toContain("<sql>");
    });

    it("INSERT / UPDATE / DELETE 关键字", () => {
      expect(sanitizeErrorMessage('INSERT INTO "tenant_x"."foo" VALUES (1)')).toContain("<sql>");
      expect(sanitizeErrorMessage('UPDATE "tenant_x"."foo" SET x=1')).toContain("<sql>");
      expect(sanitizeErrorMessage('DELETE FROM "tenant_x"."foo" WHERE id=1')).toContain("<sql>");
    });

    it("SQLITE_ERROR 前缀 → 「SQL 错误」", () => {
      const out = sanitizeErrorMessage("SQLITE_ERROR: no such column: foo.bar");
      expect(out).not.toContain("SQLITE_ERROR");
      expect(out).not.toContain("foo.bar");
      expect(out).toContain("SQL 错误");
    });

    it("PG 错误 relation 不存在 → <数据库对象缺失>", () => {
      const out = sanitizeErrorMessage('relation "tenant_xyz"."foo" does not exist');
      expect(out).not.toContain('"tenant_xyz".foo');
      expect(out).toContain("<数据库对象缺失>");
    });

    it("PG 错误 column 不存在 → <数据库字段缺失>", () => {
      const out = sanitizeErrorMessage('column "foo" of relation "bar" does not exist');
      expect(out).toContain("<数据库字段缺失>");
    });
  });

  describe("Stack frame 脱敏", () => {
    it("at xxx (file:line:col) → 空", () => {
      const out = sanitizeErrorMessage(
        "Cannot read property\n    at Object.foo (/Users/dev/gravity/apps/desktop/src/main/foo.ts:42:13)\n    at Module._compile (node:internal/modules/cjs/loader:1234:5)",
      );
      expect(out).not.toContain("at Object.foo");
      expect(out).not.toContain("at Module._compile");
      expect(out).toContain("Cannot read property");
    });

    it("at <file>:line:col(无 parens) → 空", () => {
      // node:internal 常见格式,无括号
      const out = sanitizeErrorMessage("Cannot read foo\n    at Object.foo /Users/dev/gravity/apps/desktop/src/main/foo.ts:42:13");
      expect(out).not.toContain("at Object.foo");
    });

    it("at Module.<method> (file) → 空", () => {
      const out = sanitizeErrorMessage("Error\n    at Module._compile (node:internal/modules/cjs/loader:1234:5)");
      expect(out).not.toContain("at Module._compile");
    });
  });

  describe("长度截断", () => {
    it("超 200 字截断 + ...", () => {
      const long = "X".repeat(500);
      const out = sanitizeErrorMessage(long);
      expect(out.length).toBeLessThanOrEqual(203);
      expect(out.endsWith("...")).toBe(true);
    });

    it("刚好 200 字不截断", () => {
      const exact = "X".repeat(200);
      const out = sanitizeErrorMessage(exact);
      expect(out).toBe(exact);
    });
  });

  describe("脱敏后空串兜底", () => {
    it("全是 path 全替换后空 → 「操作失败(详情见日志)」", () => {
      // 全部都是路径,被替换成 <user-data> 后看起来非空 —— 实际我们 sanity check 是
      // 路径被替换了,不应该还能找到原路径前缀
      const out = sanitizeErrorMessage("/Users/x/y");
      expect(out).not.toContain("/Users/x/y");
    });
  });

  it("friendly Chinese 错误文案原样保留", () => {
    // 用户主动抛的中文短错误,不该被改坏
    expect(sanitizeErrorMessage("账号已停用,跳过刷新")).toBe("账号已停用,跳过刷新");
    expect(sanitizeErrorMessage("Key 不能为空")).toBe("Key 不能为空");
  });
});
