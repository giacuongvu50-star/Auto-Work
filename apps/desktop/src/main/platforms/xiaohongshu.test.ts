import { describe, expect, it } from "vitest";
import { toNoteUrl, XiaohongshuAdapter } from "./xiaohongshu";

/**
 * 笔记 URL 断言(评审 #180 blocker ②)。
 *
 * 原实现只判 `url.includes("xiaohongshu.com")`,而**发布页自己就在这个域名下** ——
 * 发布失败停在原地时会被当成笔记 URL 返回 `ok:true`,后续健康监测、数据回填、
 * 失效清理全都拿着一个假链接跑,而用户以为发出去了。
 */
describe("toNoteUrl", () => {
  const PUB = "https://creator.xiaohongshu.com/publish/publish";

  it("发布页 URL 不算笔记 —— 这是原来的 bug", () => {
    expect(toNoteUrl(null, PUB)).toBeNull();
    expect(toNoteUrl(null, "https://creator.xiaohongshu.com/publish/success")).toBeNull();
  });

  it("合法笔记 URL:/explore/<24hex>", () => {
    const u = "https://www.xiaohongshu.com/explore/0123456789abcdef01234567";
    expect(toNoteUrl(null, u)).toBe(u);
  });

  it("合法笔记 URL:/discovery/item/<24hex>", () => {
    const u = "https://www.xiaohongshu.com/discovery/item/0123456789abcdef01234567";
    expect(toNoteUrl(u, PUB)).toContain("/discovery/item/");
  });

  it("「查看笔记」的相对 href 能被解析", () => {
    expect(toNoteUrl("/explore/0123456789abcdef01234567", PUB)).toBe(
      "https://www.xiaohongshu.com/explore/0123456789abcdef01234567",
    );
  });

  it("href 优先于当前页 URL", () => {
    const href = "/explore/aaaaaaaaaaaaaaaaaaaaaaaa";
    expect(toNoteUrl(href, "https://www.xiaohongshu.com/explore/bbbbbbbbbbbbbbbbbbbbbbbb")).toContain("aaaa");
  });

  it("非小红书域名一律不认(防钓鱼 / 跳转劫持)", () => {
    expect(toNoteUrl("https://evil.com/explore/0123456789abcdef01234567", PUB)).toBeNull();
  });

  it("id 长度不对不认", () => {
    expect(toNoteUrl(null, "https://www.xiaohongshu.com/explore/abc")).toBeNull();
  });

  it("非法输入不抛", () => {
    expect(() => toNoteUrl("not a url", "also not a url")).not.toThrow();
    expect(toNoteUrl(null, "")).toBeNull();
  });
});

/**
 * 评审 M2 段:辅助发布预填 —— prefillNote 接口契约锁住。
 *
 * 注:CDP fill 步骤用真 Chrome 才能验证,这里只锁:
 * - adapter 同时有 publishNote 和 prefillNote(不互相 alias)
 * - channel = xiaohongshu
 * - 两个方法都返 Promise(runtime 形态正确)
 *
 * 主要防:未来有人把 prefillNote 改成 publishNote 的别名(直接复用 publishNote),
 * 那就丢失了「不点发布」的承诺。
 */
describe("XiaohongshuAdapter.prefillNote —— 接口契约", () => {
  it("adapter 同时实现 publishNote 与 prefillNote 两个方法(防被 alias 掉)", () => {
    const adapter = new XiaohongshuAdapter();
    expect(typeof adapter.publishNote).toBe("function");
    expect(typeof adapter.prefillNote).toBe("function");
    expect(adapter.publishNote).not.toBe(adapter.prefillNote);
  });

  it("channel 是 xiaohongshu", () => {
    const adapter = new XiaohongshuAdapter();
    expect(adapter.channel).toBe("xiaohongshu");
  });

  it("publishNote 和 prefillNote 方法签名都是 async(返 Promise)", () => {
    // 不实际调用(undefined ctx 会让内部 await ctx.context.newPage() 抛),
    // 仅验证 method 本身是 async(runtime 检测函数对象属性)。
    const adapter = new XiaohongshuAdapter();
    // async 方法的 length 通常为 declared param 数,constructor 是 AsyncFunction
    expect(adapter.publishNote.constructor.name).toBe("AsyncFunction");
    expect(adapter.prefillNote.constructor.name).toBe("AsyncFunction");
  });
});
