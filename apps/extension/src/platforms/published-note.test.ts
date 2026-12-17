// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readPublishedNote, readPublishedNoteWhenReady } from "./published-note";
import { findPublishedNote } from "../background/published-note";
const uid = "a".repeat(24), note = "b".repeat(24);
const task = { requestId: "request", channel: "xiaohongshu" as const, expectedAccountId: uid, title: "测试作品" };
const url = `https://www.xiaohongshu.com/explore/${note}`;
const evidence = { requestId: task.requestId, loggedAccountId: uid, sourceAccountId: uid, title: task.title, url };
/** 小红书这条从**页面 DOM** 读身份,不用注入的取值函数 */
const read = (doc: Document, href: string, t: typeof task) => readPublishedNote(doc, href, t, () => null);
beforeEach(() => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  document.body.innerHTML = `<aside><a href="https://www.xiaohongshu.com/user/profile/${uid}">我</a></aside><article id="noteContainer"><div class="author-container"><a href="https://www.xiaohongshu.com/user/profile/${uid}">作者</a></div><h1 id="detail-title">测试作品</h1></article>`;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it('网页加载完成但笔记列表延迟返回时等待目标卡片', async () => {
  document.body.innerHTML = '<div class="tab-bar"><div class="tab-item tab-item--active">已发布</div></div>';
  const result = readPublishedNoteWhenReady(document, 'https://creator.xiaohongshu.com/new/note-manager', task, () => uid);
  document.body.insertAdjacentHTML('beforeend', `<div class="note-card" data-impression='{"noteTarget":{"value":{"noteId":"${note}"}}}'><div class="note-card__title">测试作品</div></div>`);
  await expect(result).resolves.toEqual(evidence);
});
it('刷新回全部列表后自动切换已发布，等待同 ID 新卡片再保存', async () => {
  const card = `<div class="note-card" data-impression='{"noteTarget":{"value":{"noteId":"${note}"}}}'><div class="note-card__title">测试作品</div></div>`;
  document.body.innerHTML = `<div class="tab-bar"><button class="tab-item tab-item--active">全部</button><button class="tab-item">已发布</button></div>${card}`;
  const tabs = document.querySelectorAll('button');
  const clicked = vi.fn(() => {
    tabs[0].classList.remove('tab-item--active');
    tabs[1].classList.add('tab-item--active');
    document.querySelector('.note-card')!.outerHTML = card;
  });
  tabs[1].addEventListener('click', clicked);
  await expect(readPublishedNoteWhenReady(document, 'https://creator.xiaohongshu.com/new/note-manager', task, () => uid)).resolves.toEqual(evidence);
  expect(clicked).toHaveBeenCalledTimes(1);
});
it("无需指标或复制链接即可核对本人作品，移除分享查询参数", () => {
  expect(read(document, url + "?xsec_token=example", task)).toEqual(evidence);
});
it("作者正确但未登录本人账号，或标题不同，不能保存", () => {
  expect(() => read(document, url, { ...task, title: "另一标题" })).toThrow();
  document.querySelector("aside a")!.setAttribute("href", `https://www.xiaohongshu.com/user/profile/${"c".repeat(24)}`);
  expect(() => read(document, url, task)).toThrow();
});
it("不能将主页或后台地址当作品地址", () => {
  expect(() => read(document, `https://www.xiaohongshu.com/user/profile/${uid}`, task)).toThrow();
});
it("多个标签页打开同一作品可以去重，不同作品同标题则拒绝猜测", async () => {
  const sendMessage = vi.fn(async () => ({ result: evidence }));
  vi.stubGlobal("chrome", { tabs: { query: async () => [{ id: 1, url }, { id: 2, url }], sendMessage } });
  expect(await findPublishedNote(task)).toEqual(evidence);
  sendMessage.mockImplementation(async (id?: unknown) => ({ result: { ...evidence, url: id === 1 ? url : `https://www.xiaohongshu.com/explore/${"c".repeat(24)}` } }));
  await expect(findPublishedNote(task)).rejects.toThrow("多篇");
});

/**
 * 知乎那条走的是**创作中心的文章列表页**,不是作品详情页。
 *
 * 这不是设计取舍,是被现实逼出来的:2026-09-23 实测 `zhuanlan.zhihu.com/p/<id>` 持续被
 * 知乎风控挡(40362),页面上连标题和作者链接都没有 —— 在详情页上写选择器只能盲猜。
 * 而创作中心的列表页是通的、有标题与链接,身份也能从它自己发的 `/api/v4/me` 拿到。
 */
describe("知乎:从创作中心的文章列表读取", () => {
  const slug = "77-83-6-35-27";
  const zhihuTask = { requestId: "request-z", channel: "zhihu" as const, expectedAccountId: slug, title: "测试文章" };
  const articleUrl = "https://zhuanlan.zhihu.com/p/2086030032510755609";
  const listUrl = "https://www.zhihu.com/creator/manage/creation/all?type=article";

  beforeEach(() => {
    // 实测的条目文字形态:**类型徽章 + 标题 + 时间,三者都在 <a> 里面**
    document.body.innerHTML = `<div class="Card"><a href="${articleUrl}">文章测试文章发布于 1 分钟前</a></div>`;
  });

  it("按标题「包含」匹配,并去掉跟踪参数", () => {
    expect(readPublishedNote(document, listUrl, zhihuTask, () => slug)).toEqual({
      requestId: zhihuTask.requestId, loggedAccountId: slug, sourceAccountId: slug, title: "测试文章", url: articleUrl,
    });
  });

  /**
   * 这条锁的是真机验证抓到的那个 bug:原先要求条目文字与标题**精确相等**,
   * 而实际文字是「文章 + 标题 + 发布于 X」—— 永远匹配不上,核对会一直返 pending,
   * 表现是「发布成功了但 Gravity 一直说没确认」。
   */
  it("条目文字带徽章和时间前缀后缀,仍然要能匹配上", () => {
    expect(() => readPublishedNote(document, listUrl, zhihuTask, () => slug)).not.toThrow();
  });

  it("方案标题只是作品标题的子串时不关联", () => {
    expect(() => readPublishedNote(document, listUrl, { ...zhihuTask, title: "测试" }, () => slug)).toThrow();
  });

  it("标题对不上就不保存", () => {
    expect(() => readPublishedNote(document, listUrl, { ...zhihuTask, title: "别的标题" }, () => slug)).toThrow();
  });

  it("拿不到登录身份就停下来,不因为「没有反证」就放行", () => {
    expect(() => readPublishedNote(document, listUrl, zhihuTask, () => null)).toThrow(/登录身份/);
  });

  it("不在创作中心页面上读 —— 「这是你自己的作品」这条证据依赖那个页面", () => {
    expect(() => readPublishedNote(document, articleUrl, zhihuTask, () => slug)).toThrow();
  });

  it("命中多条时不挑一个(标题是别人标题的子串也是这种情形)", () => {
    document.body.innerHTML = `<a href="${articleUrl}">文章测试文章发布于 1 分钟前</a><a href="https://zhuanlan.zhihu.com/p/2086030032510755610">文章测试文章续篇发布于 2 分钟前</a>`;
    expect(() => readPublishedNote(document, listUrl, zhihuTask, () => slug)).toThrow(/唯一/);
  });

  it("按作品 ID 找不到时带 missing 标记；空列表且没有空态文案不算删除证据", () => {
    const verifyTask = { ...zhihuTask, expectedNoteId: "2086030032510755609" };
    document.body.innerHTML = `<a href="https://zhuanlan.zhihu.com/p/2086030032510755610">文章另一篇发布于 2 分钟前</a>`;
    try { readPublishedNote(document, listUrl, verifyTask, () => slug); throw new Error("不应通过"); }
    catch (error) {
      expect(error).toMatchObject({ code: "missing" });
      expect((error as Error).message).toContain("不在你的创作中心列表里");
    }
    document.body.innerHTML = "";
    let emptyError: unknown;
    try { readPublishedNote(document, listUrl, verifyTask, () => slug); } catch (error) { emptyError = error; }
    expect((emptyError as { code?: string } | undefined)?.code).not.toBe("missing");
    document.body.innerHTML = "<div>暂无内容</div>";
    try { readPublishedNote(document, listUrl, verifyTask, () => slug); throw new Error("不应通过"); }
    catch (error) { expect(error).toMatchObject({ code: "missing" }); }
  });
});

describe("定时核实已登记作品", () => {
  const slug = "77-83-6-35-27";
  const task = { requestId: "verify-z", channel: "zhihu" as const, expectedAccountId: slug, title: "测试文章", expectedNoteId: "2086030032510755609", verifyOnly: true };

  it("后台开页、读完关闭；命中返回 present，列表确认缺失返回 missing", async () => {
    const create = vi.fn(async () => ({ id: 7 }));
    const remove = vi.fn(async () => {});
    const get = vi.fn(async () => ({ status: "complete" }));
    const sendMessage = vi.fn(async () => ({ result: { requestId: task.requestId, loggedAccountId: slug, sourceAccountId: slug, title: "测试文章", url: "https://zhuanlan.zhihu.com/p/2086030032510755609" } }));
    vi.stubGlobal("chrome", { tabs: { create, get, sendMessage, remove } });
    const { verifyPublishedNote } = await import("../background/published-note");
    expect(await verifyPublishedNote(task)).toMatchObject({ status: "present" });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
    expect(remove).toHaveBeenCalledWith(7);
    sendMessage.mockImplementation(async () => ({ error: "这条已登记的文章不在你的创作中心列表里", code: "missing" }));
    expect(await verifyPublishedNote(task)).toMatchObject({ status: "missing" });
  });

  it("页面加载失败/没有作品 ID 只报 unknown，不当成删除", async () => {
    const { verifyPublishedNote } = await import("../background/published-note");
    expect(await verifyPublishedNote({ ...task, expectedNoteId: undefined })).toMatchObject({ status: "unknown" });
    vi.stubGlobal("chrome", { tabs: { create: async () => ({ id: 8 }), get: async () => { throw new Error("页面已关闭"); }, sendMessage: vi.fn(), remove: vi.fn() } });
    expect(await verifyPublishedNote(task)).toMatchObject({ status: "unknown" });
  });
});
it('从本人已发布列表关联重发的新作品，排除已删除旧 ID',()=>{
 const fresh='c'.repeat(24);
 const card=(id:string)=>`<div class="note-card" data-impression='{"noteTarget":{"value":{"noteId":"${id}"}}}'><div class="note-card__title">测试作品</div></div>`;
 document.body.innerHTML=`<div class="tab-bar"><div class="tab-item tab-item--active">已发布</div></div>${card(note)}${card(fresh)}`;
 const readCreator=(extra={})=>readPublishedNote(document,'https://creator.xiaohongshu.com/new/note-manager',{...task,...extra},()=>uid);
 expect(()=>readCreator()).toThrow('唯一');
 expect(readCreator({excludedNoteIds:[note]}).url).toBe(`https://www.xiaohongshu.com/explore/${fresh}`);
 document.querySelector('.tab-item')!.textContent='全部';
 expect(()=>readCreator({excludedNoteIds:[note]})).toThrow('尚未确认');
 expect(()=>readPublishedNote(document,'https://creator.xiaohongshu.com/new/note-manager',task,()=> 'd'.repeat(24))).toThrow();
});
