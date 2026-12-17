import { describe, expect, it } from "vitest";
import { HELP_TOPICS, helpIndex, helpTopicById, searchHelp } from "./topics";

/**
 * 产品知识的检索。
 *
 * 这里盯的不是「召回率」,而是**它错的时候会怎样**:检索不中要能退回目录(让模型挑),
 * 而不是返回一条不相干的条目让它照着答 —— 后者就是「一本正经地指向一个不存在的按钮」。
 */

describe("条目本身", () => {
  it("id 唯一,标题与正文都不为空", () => {
    const ids = HELP_TOPICS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of HELP_TOPICS) {
      expect(t.title.trim().length).toBeGreaterThan(0);
      expect(t.body.trim().length).toBeGreaterThan(20);
      expect(t.keywords.length).toBeGreaterThan(0);
    }
  });

  /** 一条塞太长会把整轮上下文顶掉;这份知识是给模型**查**的,不是给它背的 */
  it("单条正文有节制(<= 600 字)", () => {
    for (const t of HELP_TOPICS) expect(t.body.length).toBeLessThanOrEqual(600);
  });

  it("目录能列全", () => {
    expect(helpIndex()).toHaveLength(HELP_TOPICS.length);
  });
});

describe("按用户的问法找条目", () => {
  const cases: Array<[string, string]> = [
    ["配对码在哪填", "browser-extension"],
    ["插件连不上怎么办", "browser-extension"],
    ["为什么一直显示结果待确认", "publish-states"],
    ["自动发布到点了没发", "auto-publish-gates"],
    ["数据中心为什么没有数据", "metrics-empty"],
    ["链接检查总是无法确认", "link-check"],
    ["合规拦住了发不出去", "compliance"],
    ["关窗之后还在后台吗", "windows-tray"],
    ["合伙人能帮我发布吗", "partner"],
    ["没有配 key 会怎样", "api-key"],
  ];
  it.each(cases)("「%s」→ %s", (q, id) => {
    expect(searchHelp(q).map((t) => t.id)).toContain(id);
  });

  /** 不相干的问题**不能硬凑一条**:宁可空手回去让模型说「不确定」 */
  it("完全不相干的问题返回空", () => {
    expect(searchHelp("今天上海天气怎么样")).toEqual([]);
    expect(searchHelp("")).toEqual([]);
  });

  it("最多返回两条(别把上下文塞满)", () => {
    expect(searchHelp("发布 数据 插件 合规 档案").length).toBeLessThanOrEqual(2);
  });
});

describe("按 id 精确取", () => {
  it("取得到 / 取不到", () => {
    expect(helpTopicById("partner")?.title).toContain("合伙人");
    expect(helpTopicById("不存在的条目")).toBeUndefined();
  });
});
