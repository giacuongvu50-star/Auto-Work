import { describe, expect, it } from "vitest";
import {
  AUTO_PUBLISH_DEFAULTS,
  AUTO_PUBLISH_KEYS,
  RISK_CONSENT_FIELD_BY_CHANNEL,
  settingKeyFor,
} from "./autoPublishSettings";

/**
 * 自动发布 settings 键映射门禁
 *
 * 起因:渲染层传 camelCase、settings 表存 snake_case,而写入侧原来直接拿 payload
 * 的键当设置键 —— 打开自动发布写的是 `xhsEnabled`,publisher 读的是
 * `auto_publish_xhs`,**整条自动发布调度从来没真正跑起来过**。这类错的可怕之处
 * 在于:两边都没报错,功能就是静静地不工作。
 */
describe("AUTO_PUBLISH_KEYS", () => {
  it("设置键一律 snake_case —— 与 settings 表既有约定一致", () => {
    for (const [field, key] of Object.entries(AUTO_PUBLISH_KEYS)) {
      expect(key, `${field} 的设置键不是 snake_case`).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });

  it("渲染层字段一律 camelCase —— 与 preload 的 get() 返回形状一致", () => {
    for (const field of Object.keys(AUTO_PUBLISH_KEYS)) {
      expect(field, `${field} 不是 camelCase`).toMatch(/^[a-z][a-zA-Z0-9]*$/);
    }
  });

  it("字段名和设置键都不重复(映射必须是一一对应)", () => {
    const keys = Object.values(AUTO_PUBLISH_KEYS);
    expect(new Set(keys).size, "有两个字段映射到同一个设置键").toBe(keys.length);
  });

  it("字段名不能和设置键长得一样 —— 一样就说明有人漏了转换", () => {
    for (const [field, key] of Object.entries(AUTO_PUBLISH_KEYS)) {
      expect(key, `${field} 没做转换`).not.toBe(field);
    }
  });

  it("每个字段都有默认值(读取侧靠它兜底)", () => {
    for (const field of Object.keys(AUTO_PUBLISH_KEYS)) {
      expect(AUTO_PUBLISH_DEFAULTS, `${field} 缺默认值`).toHaveProperty(field);
    }
    // 反向:默认值表不能有多余字段
    expect(Object.keys(AUTO_PUBLISH_DEFAULTS).sort()).toEqual(Object.keys(AUTO_PUBLISH_KEYS).sort());
  });

  it("自动发布默认关闭 —— PRD §6:用户必须主动开启", () => {
    expect(AUTO_PUBLISH_DEFAULTS.xhsEnabled).toBe("0");
  });

  it("每个渠道的**同意记录**各有各的键,不共用", () => {
    // 这条钉的是实际发生过的 bug:原先只有一个 `risk_consent_xhs`,而
    // `toggleAutoPublish` 无论开哪个渠道都写它 —— 设置页里开**知乎**自动发布,
    // 同意记录落进名字叫 `_xhs` 的键,和小红书共用一条。
    // 开关早已按渠道拆开(见上面的 xhsEnabled / zhihuEnabled),同意记录当时漏了。
    const fields = Object.values(RISK_CONSENT_FIELD_BY_CHANNEL);
    expect(new Set(fields).size, "有两个渠道共用同一个同意字段").toBe(fields.length);

    const keys = fields.map((f) => AUTO_PUBLISH_KEYS[f]);
    expect(new Set(keys).size, "有两个渠道共用同一个同意设置键").toBe(keys.length);
    // 每个键都在白名单里(否则 settingKeyFor 会静默丢弃,表现为「点了同意重开就没了」)
    for (const f of fields) expect(settingKeyFor(f)).toBe(AUTO_PUBLISH_KEYS[f]);
  });

  it("settingKeyFor 是白名单:不认识的字段返 null,不放行任意设置键", () => {
    expect(settingKeyFor("xhsEnabled")).toBe("auto_publish_xhs");
    expect(settingKeyFor("deepseek_api_key")).toBeNull();
    expect(settingKeyFor("__proto__")).toBeNull();
    expect(settingKeyFor("")).toBeNull();
  });
});
