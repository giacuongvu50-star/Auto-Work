import { describe, expect, it } from "vitest";
import { BLOCKING_KINDS, complianceRejectMessage, findBlockingIssues } from "./publishGuard";

/**
 * 自动发布合规闸门(评审 #181 blocker 1)
 *
 * 这条链的终点是**真的发到平台上**,极限词在广告法下有罚则,所以这里锁死两件事:
 * 1. 标题 / 正文 / 话题标签三处都要送检 —— 少查一处就是一个绕过口;
 * 2. 软性提醒(AI 标识、软文红线)绝不能升级成拦截,否则每条内容都发不出去。
 */
describe("findBlockingIssues", () => {
  const clean = { title: "上线两周的复盘", body: "把踩过的坑记下来", hashtags: ["独立开发"] };

  it("干净内容放行", () => {
    expect(findBlockingIssues(clean, "xiaohongshu")).toEqual([]);
  });

  it("正文里的极限词要拦", () => {
    const issues = findBlockingIssues({ ...clean, body: "这是全网第一的方案" }, "xiaohongshu");
    expect(issues.map((i) => i.term)).toContain("全网第一");
  });

  it("标题里的极限词也要拦(不能只查正文)", () => {
    const issues = findBlockingIssues({ ...clean, title: "史无前例的效率工具" }, "xiaohongshu");
    expect(issues.length).toBeGreaterThan(0);
  });

  it("话题标签里的极限词同样要拦 —— 标签一样会显示在平台上", () => {
    const issues = findBlockingIssues({ ...clean, hashtags: ["躺赚"] }, "xiaohongshu");
    expect(issues.map((i) => i.term)).toContain("躺赚");
  });

  it("风险表述(正则类)要拦,不只是词表命中", () => {
    const issues = findBlockingIssues({ ...clean, body: "保证零风险" }, "xiaohongshu");
    expect(issues.some((i) => i.kind === "risky_claim")).toBe(true);
  });

  it("软性提醒不参与拦截:干净内容不会因为 AI 标识 / 软文红线被挡", () => {
    // checkCompliance 对每条内容都会无条件追加 ai_label / soft_ad_risk,
    // 若它们被算进阻断项,任何内容都发不出去 —— 这条锁住这个回归。
    expect(findBlockingIssues(clean, "xiaohongshu")).toHaveLength(0);
    expect(BLOCKING_KINDS.has("ai_label")).toBe(false);
    expect(BLOCKING_KINDS.has("soft_ad_risk")).toBe(false);
  });

  it("hashtags 缺省不抛", () => {
    expect(() =>
      findBlockingIssues({ title: "标题", body: "正文" } as never, "xiaohongshu"),
    ).not.toThrow();
  });
});

describe("complianceRejectMessage", () => {
  it("点名具体命中词,不能只说「不合规」让用户猜", () => {
    const issues = findBlockingIssues(
      { title: "最好的工具", body: "稳赚不赔", hashtags: [] },
      "xiaohongshu",
    );
    const msg = complianceRejectMessage(issues);
    expect(msg).toContain("最好");
    expect(msg).toContain(String(issues.length));
  });

  /**
   * 还要说清**在哪一段**。
   *
   * 2026-09-23 实机反馈:用户在发布助手上看到「存在 1 项阻断性合规问题,不能发布:万能」——
   * 词是点到了,但一篇文章几百上千字,他得自己通读去找那个「万能」在哪。
   */
  it("指明命中词在哪一段(标题 / 正文 / 话题标签)", () => {
    const titleHit = complianceRejectMessage(findBlockingIssues({ title: "万能工具", body: "正文", hashtags: [] }, "xiaohongshu"));
    expect(titleHit).toContain("标题中出现「万能」");

    const bodyHit = complianceRejectMessage(findBlockingIssues({ title: "标题", body: "这是个万能方案", hashtags: [] }, "xiaohongshu"));
    expect(bodyHit).toContain("正文中出现「万能」");

    const tagHit = complianceRejectMessage(findBlockingIssues({ title: "标题", body: "正文", hashtags: ["万能"] }, "xiaohongshu"));
    expect(tagHit).toContain("话题标签中出现「万能」");
  });

  it("定位不出来时不写位置 —— 说错位置比不说更耽误事", () => {
    // 构造一条没有 term 的问题:位置无从判断,文案就退回原样(只给 detail)
    const msg = complianceRejectMessage([{ kind: "banned_word", detail: "一段没有点名词的说明" }]);
    expect(msg).toContain("一段没有点名词的说明");
    expect(msg).not.toContain("中出现");
  });
});
