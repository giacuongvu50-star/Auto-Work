import { describe, expect, it } from "vitest";
import {
  COMMENT_FOLLOWUP_DEFAULTS,
  COMMENT_FOLLOWUP_KEYS,
  DISMISSED_RECORDS_MAX,
  parseDismissedRecords,
  settingKeyFor,
} from "./commentFollowupSettings";

/**
 * 评论跟进 settings 键映射门禁
 *
 * 与 AUTO_PUBLISH_KEYS 同套门禁:渲染层传 camelCase,settings 表存 snake_case;
 * 不走映射直接当 settings 键写,两边永远对不上 —— 调度器静默不工作
 * (评审 §3 段 PR-C 配套)。
 */
describe("COMMENT_FOLLOWUP_KEYS", () => {
  it("设置键一律 snake_case —— 与 settings 表既有约定一致", () => {
    for (const [field, key] of Object.entries(COMMENT_FOLLOWUP_KEYS)) {
      expect(key, `${field} 的设置键不是 snake_case`).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });

  it("渲染层字段一律 camelCase —— 与 preload 的 get() 返回形状一致", () => {
    for (const field of Object.keys(COMMENT_FOLLOWUP_KEYS)) {
      expect(field, `${field} 不是 camelCase`).toMatch(/^[a-z][a-zA-Z0-9]*$/);
    }
  });

  it("字段名和设置键都不重复(映射必须是一一对应)", () => {
    const keys = Object.values(COMMENT_FOLLOWUP_KEYS);
    expect(new Set(keys).size, "有两个字段映射到同一个设置键").toBe(keys.length);
  });

  it("字段名不能和设置键长得一样 —— 一样就说明有人漏了转换", () => {
    for (const [field, key] of Object.entries(COMMENT_FOLLOWUP_KEYS)) {
      expect(key, `${field} 没做转换`).not.toBe(field);
    }
  });

  it("每个字段都有默认值(读取侧靠它兜底)", () => {
    for (const field of Object.keys(COMMENT_FOLLOWUP_KEYS)) {
      expect(COMMENT_FOLLOWUP_DEFAULTS, `${field} 缺默认值`).toHaveProperty(field);
    }
    // 反向:默认值表不能有多余字段
    expect(Object.keys(COMMENT_FOLLOWUP_DEFAULTS).sort()).toEqual(
      Object.keys(COMMENT_FOLLOWUP_KEYS).sort(),
    );
  });

  it("默认 opt-in:enabled 默认关闭,用户必须主动开启", () => {
    expect(COMMENT_FOLLOWUP_DEFAULTS.enabled).toBe("0");
  });

  it("默认 opt-in:llmConsent 默认关闭,避免悄悄烧 deepseek 配额", () => {
    expect(COMMENT_FOLLOWUP_DEFAULTS.llmConsent).toBe("0");
  });

  it("settingKeyFor 是白名单:不认识的字段返 null,不放行任意设置键", () => {
    expect(settingKeyFor("enabled")).toBe("comment_followup_enabled");
    expect(settingKeyFor("intervalMin")).toBe("comment_followup_interval_min");
    expect(settingKeyFor("staleDays")).toBe("comment_followup_stale_days");
    expect(settingKeyFor("llmConsent")).toBe("comment_followup_llm_consent");
    expect(settingKeyFor("dismissedRecords")).toBe("comment_followup_dismissed_records");
    // 不认识的字段
    expect(settingKeyFor("comment_followup_enabled")).toBeNull();
    expect(settingKeyFor("deepseek_api_key")).toBeNull();
    expect(settingKeyFor("__proto__")).toBeNull();
    expect(settingKeyFor("")).toBeNull();
  });

  it("dismissedRecords 默认空数组(字符串形式)", () => {
    expect(COMMENT_FOLLOWUP_DEFAULTS.dismissedRecords).toBe("[]");
  });
});

/**
 * 评审 §3 段(PR-F 后续):dismissedRecords 解析容错 + 上限裁剪。
 * 用户 settings 表里的值可能:
 * - null(未设置)→ []
 * - JSON 损坏 → []
 * - 非数组 → []
 * - 数组含非字符串 → 仅保留 string
 * - 数组超过 DISMISSED_RECORDS_MAX → 裁剪到末尾(最新的 dismiss)
 */
describe("parseDismissedRecords", () => {
  it("null → []", () => {
    expect(parseDismissedRecords(null)).toEqual([]);
  });
  it("空字符串 → []", () => {
    expect(parseDismissedRecords("")).toEqual([]);
  });
  it("JSON 损坏 → [],不抛错", () => {
    expect(parseDismissedRecords("{not json")).toEqual([]);
  });
  it("非数组 JSON(对象)→ []", () => {
    expect(parseDismissedRecords('{"foo":"bar"}')).toEqual([]);
  });
  it("非数组 JSON(数字)→ []", () => {
    expect(parseDismissedRecords("42")).toEqual([]);
  });
  it("字符串数组 → 原样", () => {
    expect(parseDismissedRecords('["r-1","r-2","r-3"]')).toEqual(["r-1", "r-2", "r-3"]);
  });
  it("混合类型数组 → 仅保留 string", () => {
    expect(parseDismissedRecords('["r-1",42,null,"r-2"]')).toEqual(["r-1", "r-2"]);
  });
  it("超过 DISMISSED_RECORDS_MAX → 裁剪到末尾 N 条(最新的 dismiss 优先)", () => {
    const tooMany = Array.from({ length: DISMISSED_RECORDS_MAX + 5 }, (_, i) => `r-${i}`);
    const parsed = parseDismissedRecords(JSON.stringify(tooMany));
    expect(parsed).toHaveLength(DISMISSED_RECORDS_MAX);
    expect(parsed[0]).toBe("r-5"); // 丢掉前 5 条
    expect(parsed[parsed.length - 1]).toBe(`r-${DISMISSED_RECORDS_MAX + 4}`);
  });
});