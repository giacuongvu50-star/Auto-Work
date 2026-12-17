import { describe, expect, it } from "vitest";
import { parseVisibleCount, validateCollectionBatch, collectionCanonical, xhsId, zhihuId, douyinId, bilibiliId, type CollectionBatch } from "./collection";

export function exampleBatch(): CollectionBatch {
  return { protocolVersion: "1.0", taskId: "task_test", batchId: "1", profileId: "profile_test", accountId: "account_test", publishRecordId: "record_test", platform: "xiaohongshu", sourceAccountId: "aaaaaaaaaaaaaaaaaaaaaaaa", loggedAccountId: "aaaaaaaaaaaaaaaaaaaaaaaa", noteId: "bbbbbbbbbbbbbbbbbbbbbbbb", capturedAt: 1_780_000_000_000, adapterVersion: "xhs-visible-2", scope: "lifetime", metrics: { likes: parseVisibleCount("1.2万"), favorites: parseVisibleCount("0"), comments: parseVisibleCount(null) } };
}
describe("采集协议", () => {
  it.each([["1.2万", 12000, "approximate"], ["0", 0, "exact"], ["1,234", 1234, "exact"], ["3.4亿", 340000000, "approximate"], ["16.6亿", 1660000000, "approximate"], [null, null, "missing"], ["评论", null, "missing"], ["-3", null, "missing"], ["12+", null, "missing"]])("解析 %s 保留含义", (raw, value, precision) => {
    expect(parseVisibleCount(raw as string | null)).toMatchObject({ value, precision, rawText: raw });
  });
  it("拒绝凭据或任意附加字段、错误数值和空结果", () => {
    const b = exampleBatch();
    expect(validateCollectionBatch(b)).toEqual(b);
    expect(() => validateCollectionBatch({ ...b, cookie: "not-a-real-cookie" })).toThrow();
    expect(() => validateCollectionBatch({ ...b, metrics: { ...b.metrics, likes: { ...b.metrics.likes, value: 12 } } })).toThrow();
    expect(() => validateCollectionBatch({ ...b, metrics: { likes: parseVisibleCount(null), favorites: parseVisibleCount(null), comments: parseVisibleCount(null) } })).toThrow();
  });
  it("摘要不依赖对象键顺序，页面链接不携带凭据", () => {
    const b = exampleBatch();
    expect(collectionCanonical({ ...b, metrics: { comments: b.metrics.comments, likes: b.metrics.likes, favorites: b.metrics.favorites } })).toBe(collectionCanonical(b));
    expect(xhsId("https://www.xiaohongshu.com/explore/bbbbbbbbbbbbbbbbbbbbbbbb?xsec_token=ignored", "note")).toBe(b.noteId);
    expect(xhsId("https://www.xiaohongshu.com.evil.test/explore/bbbbbbbbbbbbbbbbbbbbbbbb", "note")).toBeNull();
  });
});

/**
 * 渠道泛化(2026-09-21,知乎接入)。
 *
 * 这几条锁的是「**每个渠道的规则各管各的**」—— 最容易出的错就是拿一个渠道的格式去校验
 * 另一个:那样要么把知乎整批拒在门口,要么反过来把不该收的收进来。而这两种失败都发生在
 * 「采集到了却存不进去」这一层,是线上最难查的那类。
 */
describe("采集协议的渠道泛化", () => {
  /** 知乎批次:问题/回答 id 是**纯数字**、用户 id 是自定义字符串 —— 都不是 xhs 那种 24 位 hex */
  function zhihuBatch(): CollectionBatch {
    return {
      ...exampleBatch(),
      platform: "zhihu",
      adapterVersion: "zhihu-visible-2",
      sourceAccountId: "zhihu-user-abc",
      loggedAccountId: "zhihu-user-abc",
      noteId: "1234567890",
    };
  }

  it("知乎批次能通过(数字 id + 自定义用户名)", () => {
    const b = zhihuBatch();
    expect(validateCollectionBatch(b)).toEqual(b);
  });

  it("xhs 批次不受影响(向后兼容)", () => {
    const b = exampleBatch();
    expect(validateCollectionBatch(b)).toEqual(b);
  });

  /** B站批次:账号 id 是纯数字 mid、内容 id 是 BV 号 —— 两者**不同形**,这正是按字段分规则的由来 */
  function bilibiliBatch(): CollectionBatch {
    return {
      ...exampleBatch(),
      platform: "bilibili",
      adapterVersion: "bilibili-visible-3",
      sourceAccountId: "12345678",
      loggedAccountId: "12345678",
      noteId: "BV1xx411c7mD",
    };
  }

  /** 抖音批次:账号 id 是 sec_uid、内容 id 是长数字串 */
  function douyinBatch(): CollectionBatch {
    return {
      ...exampleBatch(),
      platform: "douyin",
      adapterVersion: "douyin-visible-4",
      sourceAccountId: "MS4wLjABAAAAabcdefghijklmnop",
      loggedAccountId: "MS4wLjABAAAAabcdefghijklmnop",
      noteId: "7300000000000000000",
    };
  }

  it("抖音 / B站批次能通过(与 xhs 的 id 形态完全不同)", () => {
    expect(validateCollectionBatch(douyinBatch())).toEqual(douyinBatch());
    expect(validateCollectionBatch(bilibiliBatch())).toEqual(bilibiliBatch());
  });
  it('B站播放量保留原文和约数，参与摘要且不接受伪造数值和额外指标', () => {
    const b = bilibiliBatch();
    b.metrics.views = parseVisibleCount('1.2万');
    expect(validateCollectionBatch(b).metrics.views).toMatchObject({ value: 12000, precision: 'approximate' });
    expect(collectionCanonical({ ...b, metrics: { ...b.metrics, views: parseVisibleCount('1.3万') } })).not.toBe(collectionCanonical(b));
    expect(() => validateCollectionBatch({ ...b, metrics: { ...b.metrics, views: { ...b.metrics.views, value: 1 } } })).toThrow();
    expect(validateCollectionBatch({ ...exampleBatch(), metrics: { ...exampleBatch().metrics, views: parseVisibleCount('1') } }).metrics.views?.value).toBe(1);
    expect(() => validateCollectionBatch({ ...b, metrics: { ...b.metrics, coins: parseVisibleCount('1') } })).toThrow();
  });

  it("不能用别的渠道的 id 格式校验当前渠道", () => {
    // xhs 规则要求 24 位 hex —— 换成纯数字(知乎那种)必须被拒
    expect(() => validateCollectionBatch({ ...exampleBatch(), noteId: "1234567890" })).toThrow();
    // 反过来:知乎的内容 id 是纯数字,拿 24 位 hex 蒙混必须被拒
    // (2026-09-22 收紧 —— 在这之前知乎的规则字母数字都收,这条反而是放行的)
    expect(() => validateCollectionBatch({ ...zhihuBatch(), noteId: "bbbbbbbbbbbbbbbbbbbbbbbb" })).toThrow();
  });

  it("账号 id 与内容 id 分属两条规则 —— 拿一个当另一个用必须被拒", () => {
    // B站的 mid 与 BV 号形态不同,所以这两条都该拒;共用一条宽松正则就拦不住了
    expect(() => validateCollectionBatch({ ...bilibiliBatch(), noteId: "12345678" })).toThrow();
    expect(() => validateCollectionBatch({ ...bilibiliBatch(), sourceAccountId: "BV1xx411c7mD" })).toThrow();
    // 抖音的 sec_uid 不是数字,当作品 id 必须被拒
    expect(() => validateCollectionBatch({ ...douyinBatch(), noteId: "MS4wLjABAAAAabcdefghijklmnop" })).toThrow();
  });

  it("未知渠道直接拒", () => {
    expect(() => validateCollectionBatch({ ...exampleBatch(), platform: "weibo" })).toThrow();
    // 原型链上的键不能被当成渠道(白名单是从 PLATFORM_ID_PATTERNS 派生的,这里锁住派生方式)
    expect(() => validateCollectionBatch({ ...exampleBatch(), platform: "__proto__" })).toThrow();
    expect(() => validateCollectionBatch({ ...exampleBatch(), platform: "constructor" })).toThrow();
  });

  it("适配器版本必须与渠道匹配 —— 混用直接拒", () => {
    // 老扩展若把 xhs 的版本号贴到知乎批次上,说明它根本不懂知乎的 DOM,必须拒
    expect(() => validateCollectionBatch({ ...zhihuBatch(), adapterVersion: "xhs-visible-1" })).toThrow();
    expect(() => validateCollectionBatch({ ...exampleBatch(), adapterVersion: "zhihu-visible-2" })).toThrow();
    expect(() => validateCollectionBatch({ ...douyinBatch(), adapterVersion: "bilibili-visible-2" })).toThrow();
    expect(() => validateCollectionBatch({ ...bilibiliBatch(), adapterVersion: "douyin-visible-1" })).toThrow();
  });
});

/**
 * 知乎 URL 解析。
 *
 * 这层是**安全边界**:采集的数据来自「当前打开的页面」,所以「这个 URL 是不是目标内容页」
 * 必须判准 —— 判松了,一个伪装域名的页面就能喂给 Gravity 一批假数据。
 */
describe("zhihuId(URL 解析)", () => {
  it("回答:取的是**回答** id,不是问题 id", () => {
    expect(zhihuId("https://www.zhihu.com/question/123456/answer/789012", "answer")).toBe("789012");
  });

  it("文章在 zhuanlan 域名下 —— 只认 www 会把文章全判失败", () => {
    expect(zhihuId("https://zhuanlan.zhihu.com/p/987654", "article")).toBe("987654");
    // 反过来:拿 www 的文章路径也不该被当成文章
    expect(zhihuId("https://www.zhihu.com/p/987654", "article")).toBeNull();
  });

  it("想法:/pin/<id>", () => {
    expect(zhihuId("https://www.zhihu.com/pin/112233", "pin")).toBe("112233");
  });

  it("用户 slug 可以是自定义字符串(不是纯数字)", () => {
    // 这正是不用同一套正则的理由:知乎的账号 id 与内容 id 形态完全不同
    expect(zhihuId("https://www.zhihu.com/people/zhang-san-abc", "account")).toBe("zhang-san-abc");
  });

  it("类型不匹配时返回 null(拿想法 URL 当回答解)", () => {
    expect(zhihuId("https://www.zhihu.com/pin/112233", "answer")).toBeNull();
    expect(zhihuId("https://www.zhihu.com/question/1/answer/2", "pin")).toBeNull();
  });

  it("非知乎域名与钓鱼域名一律不认", () => {
    expect(zhihuId("https://evil.com/question/1/answer/2", "answer")).toBeNull();
    // 与 xhsId 测试同款攻击:把知乎域名当前缀拼在自己的域名上
    expect(zhihuId("https://www.zhihu.com.evil.test/question/1/answer/2", "answer")).toBeNull();
  });

  it("http / 带端口 / 带凭据都不认", () => {
    expect(zhihuId("http://www.zhihu.com/question/1/answer/2", "answer")).toBeNull();
    expect(zhihuId("https://www.zhihu.com:8443/question/1/answer/2", "answer")).toBeNull();
    expect(zhihuId("https://u:p@www.zhihu.com/question/1/answer/2", "answer")).toBeNull();
  });

  it("非法输入不抛", () => {
    expect(() => zhihuId(null, "answer")).not.toThrow();
    expect(zhihuId("not a url", "answer")).toBeNull();
  });
});

const AWEME = "7300000000000000000";
const SEC_UID = "MS4wLjABAAAAabcdefghijklmnop";

describe("douyinId(URL 解析)", () => {
  it("详情页:/video/ 与 /note/ 是同一 id 空间(视频与图文)", () => {
    expect(douyinId(`https://www.douyin.com/video/${AWEME}`, "video")).toBe(AWEME);
    expect(douyinId(`https://www.douyin.com/note/${AWEME}`, "video")).toBe(AWEME);
  });

  it("弹窗形态:从个人主页点开作品,路径不变、id 挂在 query 上", () => {
    // 这是最自然的操作路径,不是边角情况 —— 不认它会出现「明明打开了作品页却说不在目标页」
    expect(douyinId(`https://www.douyin.com/user/${SEC_UID}?modal_id=${AWEME}`, "video")).toBe(AWEME);
    // 没有 modal_id 的个人主页不是作品页
    expect(douyinId(`https://www.douyin.com/user/${SEC_UID}`, "video")).toBeNull();
  });

  it("个人主页取 sec_uid;作品页上没有账号 id", () => {
    expect(douyinId(`https://www.douyin.com/user/${SEC_UID}`, "account")).toBe(SEC_UID);
    expect(douyinId(`https://www.douyin.com/video/${AWEME}`, "account")).toBeNull();
  });

  it("位数不对的作品 id 不认", () => {
    expect(douyinId("https://www.douyin.com/video/123", "video")).toBeNull();
  });

  it("短链不认 —— 展开要发网络请求,违反「只读当前页」", () => {
    expect(douyinId("https://v.douyin.com/abcdefg/", "video")).toBeNull();
  });

  it("非抖音域名与钓鱼域名一律不认", () => {
    expect(douyinId(`https://evil.com/video/${AWEME}`, "video")).toBeNull();
    expect(douyinId(`https://www.douyin.com.evil.test/video/${AWEME}`, "video")).toBeNull();
  });

  it("http / 带端口 / 带凭据都不认", () => {
    expect(douyinId(`http://www.douyin.com/video/${AWEME}`, "video")).toBeNull();
    expect(douyinId(`https://www.douyin.com:8443/video/${AWEME}`, "video")).toBeNull();
    expect(douyinId(`https://u:p@www.douyin.com/video/${AWEME}`, "video")).toBeNull();
  });

  it("非法输入不抛", () => {
    expect(() => douyinId(null, "video")).not.toThrow();
    expect(douyinId("not a url", "video")).toBeNull();
  });
});

const BV = "BV1xx411c7mD";

describe("bilibiliId(URL 解析)", () => {
  it("视频页取 BV 号;结尾斜杠与分 P 参数不影响", () => {
    expect(bilibiliId(`https://www.bilibili.com/video/${BV}`, "video")).toBe(BV);
    expect(bilibiliId(`https://www.bilibili.com/video/${BV}/?p=2&t=30`, "video")).toBe(BV);
  });

  it("个人空间取 mid(纯数字)", () => {
    expect(bilibiliId("https://space.bilibili.com/12345678", "account")).toBe("12345678");
    expect(bilibiliId("https://space.bilibili.com/12345678/", "account")).toBe("12345678");
  });

  it("两个域名不能混用 —— 判错就是把空间页当视频页读", () => {
    expect(bilibiliId("https://space.bilibili.com/12345678", "video")).toBeNull();
    expect(bilibiliId(`https://www.bilibili.com/video/${BV}`, "account")).toBeNull();
  });

  it("av 号不认 —— 支持它就得在安全边界里内嵌一个换算算法", () => {
    expect(bilibiliId("https://www.bilibili.com/video/av170001", "video")).toBeNull();
  });

  it("番剧与短链不认 —— 番剧是 PGC,不是用户自己的作品", () => {
    expect(bilibiliId("https://www.bilibili.com/bangumi/play/ep123456", "video")).toBeNull();
    expect(bilibiliId("https://b23.tv/abcdefg", "video")).toBeNull();
  });

  it("BV 号字母表剔除了易混字符 —— 带 0 / O / l 的不认", () => {
    expect(bilibiliId("https://www.bilibili.com/video/BV100411c7mD", "video")).toBeNull();
    expect(bilibiliId("https://www.bilibili.com/video/BV1OO411c7mD", "video")).toBeNull();
    expect(bilibiliId("https://www.bilibili.com/video/BV1ll411c7mD", "video")).toBeNull();
  });

  it("非 B站域名与钓鱼域名一律不认", () => {
    expect(bilibiliId(`https://evil.com/video/${BV}`, "video")).toBeNull();
    expect(bilibiliId(`https://www.bilibili.com.evil.test/video/${BV}`, "video")).toBeNull();
  });

  it("http / 带端口 / 带凭据都不认", () => {
    expect(bilibiliId(`http://www.bilibili.com/video/${BV}`, "video")).toBeNull();
    expect(bilibiliId(`https://www.bilibili.com:8443/video/${BV}`, "video")).toBeNull();
    expect(bilibiliId(`https://u:p@www.bilibili.com/video/${BV}`, "video")).toBeNull();
  });

  it("非法输入不抛", () => {
    expect(() => bilibiliId(null, "video")).not.toThrow();
    expect(bilibiliId("not a url", "video")).toBeNull();
  });
});

it("标题可选且进入摘要，拒绝空白、超长和非文本标题", () => {
 const batch = exampleBatch();
 expect(validateCollectionBatch(batch).title).toBeUndefined();
 expect(validateCollectionBatch({...batch,title:'实际笔记标题'}).title).toBe('实际笔记标题');
 expect(collectionCanonical({...batch,title:'实际笔记标题'})).not.toBe(collectionCanonical(batch));
 for (const title of ['', ' ', ' 标题 ', '字'.repeat(201), null, 123]) expect(()=>validateCollectionBatch({...batch,title})).toThrow('标题');
 const canonical = JSON.parse(collectionCanonical(batch));
 expect(canonical).toHaveLength(14); // 无标题旧批次保持原摘要格式
});
