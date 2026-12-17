import { describe, expect, it } from "vitest";
import { parseZhihuProfileStats, parseZhihuNoteMetrics, ZhihuAdapter } from "./zhihu";

/**
 * 页面文本解析。
 *
 * 浏览器自动化里能单测的部分不多,这两块是其中**最该测**的:解析错了不会抛异常,
 * 只会安静地写进一个错数字,然后上层拿它画趋势图、算增长率 —— 没人会发现。
 */
describe("parseZhihuProfileStats", () => {
  /** 2026-09-22 从真实个人主页抓下来的侧栏正文(节选,保留原换行) */
  const PROFILE_TEXT =
    "今日新增赞同数\n0\n进入创作中心\n等你来答\n关注了\n2\n关注者\n0\n关注的话题\n0\n关注的专栏\n0\n关注的问题\n0\n关注的收藏夹\n0\n个人主页被浏览 20 次\n";

  it("抓出关注数与关注者数 —— 关注数的标签是「关注了」", () => {
    const s = parseZhihuProfileStats(PROFILE_TEXT);
    expect(s.followingCount).toBe(2);
    expect(s.followerCount).toBe(0);
  });

  /**
   * 这条锁的是一个真实 bug(2026-09-22 用户报「关注显示 4,我实际是 2」)。
   *
   * 旧实现读创作中心首页、用 `关注(?!者)` 全页扫第一个匹配。而该页右侧「影响力榜」把
   * 每个用户的「+关注」按钮与**下一位的排名数字**渲染成相邻两行,innerText 压平后形如
   * 「关注\n4」—— 于是榜单第 4 名的名次被当成关注数写进库。前 3 名用奖牌图标没有数字,
   * 所以第一个带数字的恰好是第 4 名,和用户的真实关注数毫无关系。
   *
   * 这个错**不抛异常**,还会被上层拿去画趋势。所以样本用真实抓下来的文本,不用手造的。
   */
  it("创作中心榜单的排名数字不能被当成关注数", () => {
    const creatorText =
      "关注\n写回答\n试试帮他/她解答吧\n关注\n苏澄宇\n新知答主,猫等\n关注\n4\n斜绿天蛾\n新知答主\n关注\n5\n中科院之声\n新知答主\n";
    const s = parseZhihuProfileStats(creatorText);
    expect(s.followingCount).toBeUndefined();
    expect(s.followerCount).toBeUndefined();
  });

  it("「关注了」与「关注者」不能互相串位", () => {
    // 两者相邻排列(真实页面就是这样),标签都是「关注」开头 —— 但必须各认各的:
    // 拿一条宽松规则同时兜住,就会把粉丝数写成关注数(旧实现踩过的那个坑)
    const s = parseZhihuProfileStats("关注了\n2\n关注者\n0\n");
    expect(s.followingCount).toBe(2);
    expect(s.followerCount).toBe(0);
  });

  it("千分位逗号能解析", () => {
    expect(parseZhihuProfileStats("关注者\n12,345,678").followerCount).toBe(12345678);
  });

  it("内容数与累计赞同:知乎不公开,返回 undefined 而不是编一个", () => {
    // 个人主页侧栏只有「关注了 / 关注者 / 关注的话题 / 关注的专栏 / 关注的问题 /
    // 关注的收藏夹」;「赞同」只有「今日新增赞同数」(当日增量,不是累计)。
    // 契约里这两个字段可选 —— 缺失会被上层写成 null,好过拿含义不符的数去画趋势。
    const s = parseZhihuProfileStats(PROFILE_TEXT);
    expect(s.noteCount).toBeUndefined();
    expect(s.totalLikes).toBeUndefined();
  });

  it("抓不到时返回 undefined,不是 0", () => {
    // 0 与「没抓到」是两回事:0 会被当成真实数据落库,undefined 才会被上层忽略
    const s = parseZhihuProfileStats("这里什么都没有");
    expect(s.followerCount).toBeUndefined();
    expect(s.followingCount).toBeUndefined();
  });

  it("非法输入不抛", () => {
    expect(() => parseZhihuProfileStats("")).not.toThrow();
    expect(() => parseZhihuProfileStats("关注者\nabc")).not.toThrow();
    expect(parseZhihuProfileStats("关注者\nabc").followerCount).toBeUndefined();
  });
});

describe("parseZhihuNoteMetrics", () => {
  it("抓出赞同 / 评论 / 收藏", () => {
    expect(parseZhihuNoteMetrics("赞同 123\n评论 45\n收藏 6")).toEqual({
      likes: 123,
      comments: 45,
      favorites: 6,
    });
  });

  it("抓不到时 undefined,不是 0", () => {
    const m = parseZhihuNoteMetrics("无");
    expect(m.likes).toBeUndefined();
    expect(m.comments).toBeUndefined();
  });
});

/**
 * 知乎适配器的**契约锁**(2026-09-21 起)。
 *
 * 知乎此前是纯 stub:7 个方法全返「即将开放」。现在开始逐个替换为真实实现 ——
 * `ensureSession` / `prefillNote` 已接通,其余仍是占位。所以这里钉住一件事:
 *
 * **尚未接通的方法必须继续返回 `ok:false`**。一旦有人误把占位改成 `ok:true`,
 * 调用方(`publisher.ts` 的发布调度、`commentCollect.ts` 的评论采集、
 * `refreshStats.ts` 的账号指标)会拿着一个**假成功**往下跑 —— 发布链路会以为发出去了、
 * 指标会写进一条空记录。这类「静默成功」比直接报错难查得多。
 */
describe("ZhihuAdapter 契约", () => {
  const adapter = new ZhihuAdapter();

  it("channel 是 zhihu", () => {
    expect(adapter.channel).toBe("zhihu");
  });

  it("尚未接通的方法一律 ok:false,且带可读原因", async () => {
    // 这些方法在返回占位之前不会碰 ctx,所以传空对象是安全的
    // (一旦某个方法改成真实现,这里会因为 ctx 缺字段而失败 —— 那正是提醒该更新本测试了)
    const ctx = {} as never;

    // 只剩 publishNote 还是占位:按 docs/03-Roadmap 决策 5,发布走「辅助预填 + 人工复核」,
    // 全自动 publishNote 不在本期口径内,所以它是**有意**留着的,不是待办遗漏。
    const cases = [["publishNote", () => adapter.publishNote(ctx, {} as never)]] as const;

    for (const [name, call] of cases) {
      const r = await call();
      expect(r.ok, `${name} 尚未接通,必须返回 ok:false(静默成功会让调用方拿着假数据往下走)`).toBe(false);
      expect("error" in r && r.error, `${name} 的失败要带原因`).toBeTruthy();
    }
  });
});
