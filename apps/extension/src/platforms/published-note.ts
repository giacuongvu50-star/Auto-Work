import { verifyPublishAccount, inspectPublish, inspectCreatorReceipt } from "./xiaohongshu-publish";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import { waitForDom } from "./domWait";
import { idParserFor, xhsId, zhihuId } from "../../../../packages/core/src/collection/accounts/collection";
import { validatePublishedNote, type PublishedNoteEvidence, type PublishedNoteTask } from "../../../../packages/core/src/publishing/schedule/published-note";

class PublishedTabRequired extends Error {
  constructor(readonly command: PublishCommand) {
    super("尚未确认该作品已发布，请切换笔记管理的「已发布」列表后再核对");
  }
}
class CreatorNoteLoading extends Error {}
/** 列表已加载、身份已确认，但按作品 ID 找不到 —— 只作为「疑似删除」证据，不直接删记录。 */
export class PublishedNoteMissing extends Error {
  readonly code = "missing" as const;
}

/** 刷新会重置列表筛选；只切换已发布页签，等同一作品重新出现后再读取。 */
export async function readPublishedNoteWhenReady(doc: Document, url: string, task: PublishedNoteTask, identity: () => string | null) {
  let result: PublishedNoteEvidence | undefined, failure: unknown;
  try {
    await waitForDom(() => {
      try { result = readPublishedNote(doc, url, task, identity); return true; }
      catch (error) { failure = error; return !(error instanceof CreatorNoteLoading); }
    }, { timeoutMs: 10_000, what: "creator-note-loading" });
  } catch { throw failure; }
  if (result) return result;
  if (!(failure instanceof PublishedTabRequired)) throw failure;
  await inspectCreatorReceipt(doc, failure.command, identity);
  return readPublishedNote(doc, url, task, identity);
}

/**
 * 从浏览器读取**已发布作品**(用户自己在平台上发的,没经过 Gravity)。
 *
 * 渠道差异在**读哪一页**与**身份从哪来**,所以一个渠道一个 reader:
 *
 * | 渠道 | 页面 | 作者证据 |
 * | --- | --- | --- |
 * | 小红书 | 作品详情页 | 正文区的作者链接 |
 * | 知乎 | **创作中心的文章列表页** | 「这是你自己的列表」本身 |
 *
 * ⚠️ 知乎**不能**用详情页(与小红的形态不同,不是取舍):
 * 2026-09-23 实测 `zhuanlan.zhihu.com/p/<id>` 持续被风控挡(40362),页面上连标题和作者
 * 链接都没有 —— 在那上面写选择器只能是盲猜。而创作中心的列表页是通的、有标题与链接、
 * 且它自己也调 `/api/v4/me`(响应带 `url_token`,身份拿得到)。
 */
export function readPublishedNote(
  doc: Document,
  url: string,
  task: PublishedNoteTask,
  identity: () => string | null,
): PublishedNoteEvidence {
  const parser = idParserFor(task.channel);
  if (!parser) throw new Error("该渠道暂不支持从浏览器读取作品");
  const visible = (e: Element) => e.getClientRects().length > 0;

  if (task.channel === "zhihu") {
    // 必须在**自己的创作中心**里读 —— 那是「这些作品都是你发的」这条证据的前提
    if (!new URL(url).pathname.startsWith("/creator/manage/creation")) throw new Error("请打开知乎创作中心的内容管理页");
    const loggedAccountId = identity();
    if (!loggedAccountId) throw new Error("尚未读取到知乎登录身份；请确认已登录、刷新本页后重试");
    const title = task.title.trim();
    // 只认文章链接(`/p/`)。条目链接的文字是「文章 + 标题 + 发布于 X」,所以按**包含**
    // 匹配而不是相等;解析不出 id 的链接(导航、按钮)不算条目。
    const listed = [...doc.querySelectorAll<HTMLAnchorElement>('a[href*="/p/"]')].filter(visible)
      .map((a) => ({ href: a.href, id: parser.content(a.href), text: (a.textContent ?? "").trim().replace(/^文章\s*(.+?)\s*发布于[\s\S]+$/, "$1").trim() }))
      .filter((item): item is { href: string; id: string; text: string } => !!item.id);
    // 同一篇可能被渲染成多个链接(封面图与标题各一个),按 id 去重,href 取第一条
    const entries = [...new Map(listed.map((item) => [item.id, item])).values()];
    // 核对**已登记**的那一篇时按文章 ID 选:这条路上标题可能已经陈旧(文案发布后
    // 改过、承载它的 variant 也被「重新生成」换掉),拿它当选择器会选不中。
    const hits = task.expectedNoteId
      ? entries.filter((item) => item.id === task.expectedNoteId)
      : entries.filter((item) => item.text.includes(title));
    // 唯一性就是这里的分寸:命中多条(标题是别人标题的子串、或同一篇有多个链接)时
    // **不挑一个** —— 挑错的代价是把别的作品的链接记到这条任务上。
    if (hits.length === 0 && task.expectedNoteId) {
      // 「列表里没有」先要排除**页面还没加载**：一条文章链接都没有、也没有空列表文案时，
      // 这更像加载中/风控，不能当成删除证据。等 10 秒仍如此由上层报 unknown。
      if (!listed.length && !/暂无内容|还没有发布|暂无文章|没有更多/.test(doc.body.textContent ?? "")) {
        throw new CreatorNoteLoading("创作中心列表尚未加载");
      }
      throw new PublishedNoteMissing(`这条已登记的文章不在你的创作中心列表里${zhihuListHint(doc, visible, listed.length)}。请确认它没有被删除，并刷新本页后重试`);
    }
    if (hits.length !== 1 || (!task.expectedNoteId && hits[0].text !== title)) throw new Error(task.expectedNoteId
      ? `这条已登记的文章不在你的创作中心列表里${zhihuListHint(doc, visible, listed.length)}。请确认它没有被删除，并刷新本页后重试`
      : `无法唯一确认这篇作品${zhihuListHint(doc, visible, listed.length)}；请确认标题完全一致，或改用手动补录链接`);
    // 链接**原样用列表里命中那一条**,不拼 URL 模板:知乎的内容链接不止一种形态
    // (文章在 `zhuanlan.zhihu.com/p/<id>`,回答是 `/question/<qid>/answer/<aid>`、
    // 想法是 `/pin/<id>`),拼模板会把后两种写成别的地址。跟踪参数由
    // `validatePublishedNote` 统一去掉,所以这里不用自己清。
    //
    // 作者 = 登录身份:创作中心列出的**就是你自己**的作品,所以两者必然一致。
    // 这与小红书不同(那边从页面上的作者链接读),所以这里不是一个「恒真检查」——
    // 真正的证据是「这条标题出现在**你自己的**作品列表里」。
    return validatePublishedNote(
      { requestId: task.requestId, loggedAccountId, sourceAccountId: loggedAccountId, title: hits[0].text || task.title, url: hits[0].href },
      task,
    );
  }

  if (task.channel === "xiaohongshu" && new URL(url).origin === "https://creator.xiaohongshu.com") {
    if (new URL(url).pathname !== "/new/note-manager") throw new Error("请打开小红书笔记管理页");
    verifyPublishAccount(doc, task.expectedAccountId, identity);
    const excluded = new Set(task.excludedNoteIds ?? []);
    const cards = [...doc.querySelectorAll(".note-card")].filter(visible).flatMap(card => {
      let id: unknown;
      try { id = JSON.parse(card.getAttribute("data-impression") ?? "{}")?.noteTarget?.value?.noteId; } catch {}
      const title = card.querySelector(".note-card__title, .note-title, [data-testid='note-title']")?.textContent?.trim();
      return typeof id === "string" && /^[a-f0-9]{24}$/i.test(id) && title && !excluded.has(id) ? [{ card, id, title }] : [];
    });
    const hits = cards.filter(item => task.expectedNoteId ? item.id === task.expectedNoteId : item.title === task.title.trim());
    if (hits.length === 0) throw new CreatorNoteLoading("笔记管理页未找到对应作品，请搜索本次发布标题后再核对");
    if (hits.length !== 1) throw new Error("笔记管理页未找到唯一对应的新作品，请搜索本次发布标题；同标题多篇时请打开要关联的作品详情页");
    const hit = hits[0], noteUrl = `https://www.xiaohongshu.com/explore/${hit.id}`;
    const command: PublishCommand = { jobId: "capture", executionId: task.requestId, channel: "xiaohongshu", expectedAccountId: task.expectedAccountId, title: hit.title, body: "", images: [], submittedAt: 1, noteUrl, inspectOnly: true };
    const result = inspectPublish(doc, command, identity);
    const publishedTab = [...doc.querySelectorAll(".tab-bar .tab-item--active")].filter(visible).some(tab => tab.textContent?.trim() === "已发布");
    if (result?.phase !== "published" && !(publishedTab && !result && !/审核中|未通过|发布失败|违规/.test(hit.card.textContent ?? ""))) throw new PublishedTabRequired(command);
    return validatePublishedNote({ requestId: task.requestId, loggedAccountId: task.expectedAccountId, sourceAccountId: task.expectedAccountId, title: hit.title, url: noteUrl }, task);
  }

  // 小红书:作品详情页
  if (!xhsId(url, "note")) throw new Error("请打开已发布作品的详情页");
  const roots = [...doc.querySelectorAll("#noteContainer, .note-container")].filter(visible);
  const root = roots[0];
  if (!root || roots.some(r => r !== root && !root.contains(r))) throw new Error("作品页面尚未加载或无法唯一定位");
  const ids = (links: HTMLAnchorElement[]) => [...new Set(links.filter(visible).map(a => xhsId(a.href, "account")).filter(Boolean))];
  const logged = ids([...doc.querySelectorAll<HTMLAnchorElement>('a[href*="/user/profile/"]')].filter(a => !root.contains(a) && /^(我|我的主页)$/.test(a.textContent?.trim() ?? "")));
  const authors = ids([...root.querySelectorAll<HTMLAnchorElement>('.author-container a[href*="/user/profile/"]')]);
  const titles = [...new Set([...root.querySelectorAll('#detail-title, .note-title, [data-testid="note-title"]')].filter(visible).map(e => e.textContent?.trim()))];
  if (logged.length !== 1 || authors.length !== 1 || titles.length !== 1) throw new Error("无法确认作品作者、登录身份或标题，请打开本人作品详情页");
  // 标题是否放行由页面之外决定(读取现场要交给用户确认)，这里只做身份与链接的硬校验。
  return validatePublishedNote({ requestId: task.requestId, loggedAccountId: logged[0], sourceAccountId: authors[0], title: titles[0], url }, task, { requireTitle: !task.tolerateTitleMismatch });
}

/**
 * 读不出唯一一条时把**列表现场**带出去 —— 与采集那边 `describeButtons` 同一个分寸:
 * 报「请检查页面」等于让人自己猜,而现场就长在页面上。
 *
 * 现在只认文章链接(`a[href*="/p/"]`)。若这个账号的列表里其实是回答 / 想法,只报
 * 「0 条」会让人以为选择器过期,而真正要改的是「认哪些链接形态」—— 两件事的修法完全不同,
 * 所以顺带把页面上**能解析出来的**三种形态各有多少条报出来。
 */
function zhihuListHint(doc: Document, visible: (e: Element) => boolean, articles: number): string {
  const kinds = ["answer", "article", "pin"] as const;
  const anchors = [...doc.querySelectorAll<HTMLAnchorElement>("a[href]")].filter(visible);
  const shapes = kinds
    .map((kind) => [kind, anchors.filter((a) => !!zhihuId(a.href, kind)).length] as const)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${kind} ${count} 条`);
  return `（可见的文章链接 ${articles} 条${shapes.length ? `；页面上可解析的知乎内容链接：${shapes.join("、")}` : ""}）`;
}
