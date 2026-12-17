import { describe, expect, it } from "vitest";
import { filterSlashCommands, SLASH_COMMANDS } from "./SlashMenu";

/**
 * slash 命令过滤。
 *
 * 这个函数是**唯一真相源** —— SlashMenu 渲染哪几条、键盘 ↑↓/Enter 在哪几条之间
 * 走,都取它的结果。曾经菜单内和父组件各过滤一遍(PR #147 review #3),
 * 两边不一致时会出现「看到的是 A,回车执行的是 B」。
 */
describe("filterSlashCommands", () => {
  it("空 query → 返回全部命令", () => {
    expect(filterSlashCommands("")).toHaveLength(SLASH_COMMANDS.length);
  });

  it("按 label 前缀匹配:cl → /clear", () => {
    const r = filterSlashCommands("cl");
    expect(r.map((c) => c.id)).toEqual(["clear"]);
  });

  it("大小写不敏感", () => {
    expect(filterSlashCommands("CL").map((c) => c.id)).toEqual(["clear"]);
    expect(filterSlashCommands("ReGeN").map((c) => c.id)).toEqual(["regenerate"]);
  });

  it("按中文关键词匹配:重新 → /regenerate", () => {
    expect(filterSlashCommands("重新").map((c) => c.id)).toEqual(["regenerate"]);
  });

  it("无匹配 → 空数组(菜单据此显示「没有匹配的命令」)", () => {
    expect(filterSlashCommands("zzz-not-a-command")).toEqual([]);
  });

  it("每条命令都有 id / label / description / keywords,且 label 以 / 开头", () => {
    for (const c of SLASH_COMMANDS) {
      expect(c.id, "id").toBeTruthy();
      expect(c.label.startsWith("/"), `${c.label} 应以 / 开头`).toBe(true);
      expect(c.description, `${c.id} 缺 description`).toBeTruthy();
      expect(c.keywords.length, `${c.id} 缺 keywords`).toBeGreaterThan(0);
    }
  });

  it("id 唯一 —— 查表 dispatch 靠它,重复会静默覆盖", () => {
    const ids = SLASH_COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
