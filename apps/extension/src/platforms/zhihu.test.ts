// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readZhihu } from "./zhihu";
import { COLLECTION_VERSION, type CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";

/**
 * 知乎**内容页采集**的登录身份怎么拿。
 *
 * 这条路原先只有一条来源:顶栏 DOM 里的 `/people/` 链接 —— 而本模块头就写着
 * 「选择器为经验值,首次接通必须在真实知乎页面上实测」。2026-09-23 实机正是在这儿挂的:
 * 采集一篇刚发布的文章时报「无法确认知乎登录身份」,而人明明登录着(同一浏览器刚发完那篇)。
 *
 * 现在两条来源:先问主世界观察到的 `/api/v4/me`(发布那条路用的就是它,已实测),
 * 再退到顶栏 DOM。两条都没有时,报错要**把现场带出去** —— 是观察器没命中(改 manifest 覆盖),
 * 还是顶栏改版了(改选择器),这是两件事。
 */
const answerUrl = "https://www.zhihu.com/question/123/answer/456789";
const task = {
  protocolVersion: COLLECTION_VERSION,
  taskId: "t", profileId: "p", accountId: "a", publishRecordId: "r",
  platform: "zhihu", expectedAccountId: "someone", noteId: "456789", url: answerUrl,
} as unknown as CollectionTask;

// 带指标:core 的 `validateCollectionBatch` 要求至少认出一个,否则整批拒收
// (「页面未提供任何可识别指标」)—— 那也是采集该有的样子,不能靠「什么都没有」当通过
const page = (header: string) =>
  `<header class="AppHeader">${header}</header>
   <div class="QuestionAnswer-content">
     <div class="AuthorInfo"><a href="https://www.zhihu.com/people/someone">作者</a></div>
     <button class="VoteButton">1,234</button>
     <button class="CollectButton">56</button>
   </div>`;
const meLink = `<a href="https://www.zhihu.com/people/someone">我</a>`;

// jsdom 没有布局:`uniqueId` / `uniqueText` 的可见性判据(`getClientRects`)恒为空,
// 不桩它则什么都读不到 —— 与本仓库其它平台测试同一套写法
beforeEach(() => { vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList); });
afterEach(() => vi.restoreAllMocks());

it("观察到 /api/v4/me 时就用它 —— 顶栏读不到也照样采", () => {
  document.body.innerHTML = page("");
  const batch = readZhihu(document, answerUrl, task, () => "someone");
  expect(batch.loggedAccountId).toBe("someone");
  expect(batch.sourceAccountId).toBe("someone");
});

it("观察不到时退回顶栏 DOM 的 /people/ 链接", () => {
  document.body.innerHTML = page(meLink);
  expect(readZhihu(document, answerUrl, task, () => null).loggedAccountId).toBe("someone");
});

it("两条都没有时报错要把现场带出来（哪条来源没命中、链接有几条）", () => {
  document.body.innerHTML = page("");
  expect(() => readZhihu(document, answerUrl, task, () => null)).toThrow("登录态观察未命中");
  expect(() => readZhihu(document, answerUrl, task, () => null)).toThrow("顶栏 /people/ 链接 0 条");
  // 没传观察器时也要说得出来 —— 否则分不清「没注入」和「注入了但没命中」
  expect(() => readZhihu(document, answerUrl, task)).toThrow("顶栏 /people/ 链接 0 条");
});

/**
 * 顶栏那条**不能放宽成整页 `a[href*="/people/"]`**:正文里就有作者的链接,混进来会让
 * 「作者 == 登录账号」这条校验变成**恒真** —— 而它正是「采到的数据属于谁」的唯一依据。
 */
it("正文里的作者链接不能冒充登录身份", () => {
  document.body.innerHTML = page("");   // 顶栏空,作者链接在正文里
  expect(() => readZhihu(document, answerUrl, task, () => null)).toThrow("无法确认知乎登录身份");
  // 而作者与登录身份不一致时仍然要拦(观察到的身份说了算)
  expect(() => readZhihu(document, answerUrl, task, () => "another")).toThrow("不一致");
});

/**
 * 指标一个都没认出来时,报错要带上**页面上的按钮**。
 *
 * 这条路径从来没在真机跑通过,选择器全是经验值;而「请检查页面或适配器」等于让人自己猜。
 * 指标就渲染在那些按钮的文字里 —— 把文字与 class 报出来,下一个人才知道该改成什么。
 */
it("认不出指标时把页面上的按钮报出来", () => {
  // 页面上只有顶栏那类按钮 —— 一个指标也读不出来时,「有些什么按钮」本身就是答案
  document.body.innerHTML = `<header class="AppHeader">${meLink}</header>
    <div class="AuthorInfo"><a href="https://www.zhihu.com/people/someone">作者</a></div>
    <button class="Button">消息</button><button class="Button">私信</button>`;
  expect(() => readZhihu(document, answerUrl, task, () => "someone"))
    .toThrow("页面上的按钮：消息[Button] / 私信[Button]");
});

/**
 * 知乎的指标按钮**带标签**(「赞同 1.2 万」),而 `parseVisibleCount` 只认纯数字 ——
 * 直接喂原话会判 missing,整批就报「没有可识别指标」。先把这个数抠出来。
 */
it("指标文字带标签时抠出那个数", () => {
  document.body.innerHTML = `<header class="AppHeader">${meLink}</header>
    <div class="ContentItem-actions">
      <button class="VoteButton--up">赞同 1.2 万</button>
      <button class="CollectButton">56 收藏</button>
    </div>
    <div class="AuthorInfo"><a href="https://www.zhihu.com/people/someone">作者</a></div>`;
  const batch = readZhihu(document, answerUrl, task, () => "someone");
  expect(batch.metrics.likes).toMatchObject({ value: 12000 });
  expect(batch.metrics.favorites).toMatchObject({ value: 56 });
});

/**
 * 类名读不到时,按**标签文字**兜底。
 *
 * 知乎把 class 哈希成 `css-f8uegh` 那样,语义类时有时无 —— 2026-09-23 实机:页面对、
 * 内容也在,三个指标却一个都没读出来。而动作栏读作「赞同 1.2 万」「123 条评论」「56 收藏」,
 * 这几个词是知乎的核心词汇,比 hash 稳得多。
 */
it("类名读不到时按标签文字兜底", () => {
  document.body.innerHTML = `<header class="AppHeader">${meLink}</header>
    <div class="css-1abc"><button class="css-f8uegh">赞同 1.2 万</button><span class="css-x">123 条评论</span><div class="css-y">56 收藏</div></div>
    <div class="AuthorInfo"><a href="https://www.zhihu.com/people/someone">作者</a></div>`;
  const batch = readZhihu(document, answerUrl, task, () => "someone");
  expect(batch.metrics.likes).toMatchObject({ value: 12000 });
  expect(batch.metrics.comments).toMatchObject({ value: 123 });
  expect(batch.metrics.favorites).toMatchObject({ value: 56 });
});

/**
 * 刚发布的文章,动作栏上**一个数字都没有** —— 那不是「读不到」,是知乎渲染「零」的方式
 * (「赞同」不带数字 = 0 赞同,「添加评论」= 0 条评论)。
 *
 * 2026-09-23 实机:采集据此报「没有可识别指标」,于是**一篇新文章永远采不到基线** ——
 * 而这条链路存在的意义正是从 0 开始看它长起来。
 */
it("控件上有标签没数字 = 零（知乎就是这么渲染 0 的）", () => {
  document.body.innerHTML = `<header class="AppHeader">${meLink}</header>
    <div class="ContentItem-actions">
      <button class="Button VoteButton">赞同</button>
      <button class="Button ContentItem-action">添加评论</button>
    </div>
    <div class="AuthorInfo"><a href="https://www.zhihu.com/people/someone">作者</a></div>`;
  const batch = readZhihu(document, answerUrl, task, () => "someone");
  expect(batch.metrics.likes).toMatchObject({ value: 0 });
  expect(batch.metrics.comments).toMatchObject({ value: 0 });
});

/** 正文里的「我赞同他的观点」不能被当成 0 —— 只在**按钮**上这么推 */
it("正文里的标签文字不算零", () => {
  document.body.innerHTML = `<header class="AppHeader">${meLink}</header>
    <p>我赞同他的观点</p>
    <button class="Button ContentItem-action">添加评论</button>
    <div class="AuthorInfo"><a href="https://www.zhihu.com/people/someone">作者</a></div>`;
  const batch = readZhihu(document, answerUrl, task, () => "someone");
  expect(batch.metrics.likes).toMatchObject({ value: null });      // 只有正文里有「赞同」→ 不推 0
  expect(batch.metrics.comments).toMatchObject({ value: 0 });      // 按钮上的「添加评论」→ 0
});

/** 正文里也出现「赞同」这类词时,**命中多个不同数字就不采** —— 宁可这次采不到,也别写个错的数 */
it("标签兜底命中多个不同数字时不猜", () => {
  document.body.innerHTML = `<header class="AppHeader">${meLink}</header>
    <div class="css-1abc">赞同 1.2 万</div>
    <p>我赞同他的 3 个理由</p>
    <div class="css-2">收藏 56</div>
    <div class="AuthorInfo"><a href="https://www.zhihu.com/people/someone">作者</a></div>`;
  const batch = readZhihu(document, answerUrl, task, () => "someone");
  expect(batch.metrics.likes).toMatchObject({ value: null });   // 1.2 万 与 3 两个数 → 不猜
  expect(batch.metrics.favorites).toMatchObject({ value: 56 }); // 别的指标照常采
});

it("不在目标内容页时先拦住，不去读脏数据", () => {
  document.body.innerHTML = page(meLink);
  expect(() => readZhihu(document, "https://www.zhihu.com/question/999", task, () => "someone")).toThrow("请打开目标知乎内容页");
});
