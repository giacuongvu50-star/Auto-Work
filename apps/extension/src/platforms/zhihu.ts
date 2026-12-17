import { COLLECTION_KEYS, COLLECTION_VERSION, parseVisibleCount, zhihuId, validateCollectionBatch, type CollectionBatch, type CollectionTask } from "../../../../packages/core/src/collection/accounts/collection";
import { uniqueId, uniqueText, visible } from "./dom";

/**
 * 知乎内容页采集(回答 / 文章 / 想法)。
 *
 * 与 xhs 版的两处关键差别:
 *
 * 1. **不经过创作者后台**。知乎的互动数据就在内容**公开页**上,直接读当前页即可;
 *    xhs 得先开后台的 note-manager(那边才有完整指标),所以它的 task 里绑的是后台路径。
 * 2. **三种形态的 DOM 不同**,所以 id 校验要按形态逐个试 —— 调用方只知道 noteId,
 *    不知道用户打开的是回答还是文章。
 *
 * 纪律与 xhs 相同:**只读可见 DOM**,且**登录身份与作者身份分开读**,不用作者冒充登录账号。
 *
 * ⚠️ **选择器为经验值,首次接通必须在真实知乎页面上实测**(改版后先看这里)。
 * 本仓库还没跑过这条路径 —— 跑不通时按顺序排查:① 确认页面真的到了目标内容
 * ② DevTools 看实际 DOM ③ 改下面的选择器。
 */
export function readZhihu(doc: Document, location: string, task: CollectionTask, identity?: () => string | null): CollectionBatch {
  // 1) 必须在目标内容页。三种形态逐个试:调用方只给了 noteId,不知道是哪一种
  const kinds = ["answer", "article", "pin"] as const;
  if (!kinds.some((k) => zhihuId(location, k) === task.noteId)) {
    throw new Error("请打开目标知乎内容页");
  }

  // 2) 登录身份:**两条来源,先后有序**。
  //
  // 先问主世界观察到的 `/api/v4/me`(发布那条路用的就是它,2026-09-23 已实测),
  // 拿不到再退到顶栏 DOM 的 `/people/` 链接 —— 后者是**经验值**:本文件头早就写着
  // 「首次接通必须在真实知乎页面上实测」,而 2026-09-23 实机正是在这儿挂的:采集一篇
  // 刚发布的文章时报「无法确认知乎登录身份」,而人明明登录着(同一个浏览器刚发完那篇)。
  //
  // ⚠️ 顶栏那条**不能放宽成整页 `a[href*="/people/"]`**:正文里就有作者的 `/people/` 链接,
  // 混进来会让下面「作者 == 登录账号」那条校验变成**恒真**。所以它仍然只认顶栏,
  // 放宽的只是**诊断**里报的链接条数。
  const observed = identity?.() ?? null;
  const headerLinks = [...doc.querySelectorAll<HTMLAnchorElement>('.AppHeader a[href*="/people/"], .TopNav a[href*="/people/"]')];
  const loggedAccountId = observed ?? uniqueId(headerLinks, (href) => zhihuId(href, "account"));

  // 3) 作者身份:正文区块里的 /people/ 链接。选择器与顶栏**分开写**,两边可能同时命中,
  //    但语义不同 —— 混在一起会让「作者 == 登录账号」这个校验变成恒真
  const sourceAccountId = uniqueId(
    doc.querySelectorAll<HTMLAnchorElement>('.AuthorInfo a[href*="/people/"], .QuestionAnswer-content .AuthorInfo a[href*="/people/"]'),
    (href) => zhihuId(href, "account"),
  );

  // 两条都拿不到时才报错,并且**把现场带出去**:是观察器没命中(改 manifest 的覆盖范围),
  // 还是顶栏 DOM 变了(改选择器)—— 这两件事的修法完全不同,不能只报一句「请登录」。
  if (!loggedAccountId) {
    throw new Error(`无法确认知乎登录身份（登录态观察${observed ? "命中" : "未命中"}；顶栏 /people/ 链接 ${headerLinks.length} 条；整页 ${doc.querySelectorAll('a[href*="/people/"]').length} 条），请登录后重试`);
  }
  if (loggedAccountId !== task.expectedAccountId || sourceAccountId !== task.expectedAccountId) {
    throw new Error("知乎登录账号或内容作者与 Gravity 目标账号不一致");
  }

  // 4) 指标。知乎把「赞同 / 评论 / 收藏」渲染在正文下方;文章页与回答页的 class 不同,
  //    所以每个指标都给多个候选(与 xhs 同一个写法)
  //
  // ⚠️ **候选必须是合法 CSS**。原先「评论」那行的第一个候选写着 `button:has-text` ——
  // 那是 Playwright 的语法,`querySelectorAll` 遇到它会**直接抛**(不是返回空),
  // 于是整条采集在读指标这一步崩掉,而报出来的错跟选择器毫无关系。
  // 这条路径从没在真机跑过,所以这个错跟着一起躺了很久(2026-09-23 补测时当场抓出来)。
  const selectors: Record<string, string> = {
    likes: ".VoteButton--up, .ContentItem-actions .VoteButton, button.VoteButton",
    comments: ".Comments-container .CommentCount, .ContentItem-actions button",
    favorites: ".ContentItem-actions .CollectButton, button.CollectButton",
  };
  // 类名那条是**经验值**(知乎把 class 哈希成 `css-f8uegh` 那样,语义类时有时无),
  // 所以每个指标读不到时再用**标签文字**兜一次:动作栏读作「赞同 1.2 万」「123 条评论」
  // 「56 收藏」——这几个词是知乎的核心词汇,比 hash 稳得多。
  const metrics = Object.fromEntries(
    COLLECTION_KEYS.map((key) => {
      const byClass = parseVisibleCount(metricNumber(uniqueText(doc, selectors[key])));
      return [key, byClass.value === null ? parseVisibleCount(metricByLabel(doc, FALLBACK_LABELS[key])) : byClass];
    }),
  ) as CollectionBatch["metrics"];

  try {
    return validateCollectionBatch({
      protocolVersion: COLLECTION_VERSION,
      taskId: task.taskId,
      batchId: "1",
      profileId: task.profileId,
      accountId: task.accountId,
      publishRecordId: task.publishRecordId,
      platform: "zhihu",
      sourceAccountId,
      loggedAccountId,
      noteId: task.noteId,
      capturedAt: Date.now(),
      adapterVersion: "zhihu-visible-2",
      scope: "lifetime",
      metrics,
    });
  } catch (error) {
    // 一个指标都没认出来时,把**页面上实际长什么样**带出去。
    //
    // 这条路径从来没在真机跑通过,选择器全是经验值(见文件头),而「请检查页面或适配器」
    // 等于让人自己猜。指标就渲染在那些按钮的文字里,把按钮的文字与 class 报出来,
    // 下一个人才知道该把选择器改成什么 —— 与发布那条路「失败要说清现场」同一个分寸。
    if (!(error instanceof Error) || !error.message.includes("可识别指标")) throw error;
    throw new Error(`${error.message}（页面上的按钮：${describeButtons(doc)}）`);
  }
}

/** 标签兜底用的词 —— 就是知乎动作栏上那几个 |
 *  注意「评论」：正文里也可能出现这两个字，所以命中多个不同数字时一律返 null(见下) */
const FALLBACK_LABELS: Record<string, string[]> = {
  likes: ["赞同"],
  comments: ["评论"],
  favorites: ["收藏"],
};

/**
 * 按**标签文字**读指标(类名读不到时的兜底)。
 *
 * 只认**短文本**(≤ 24 字)里的数字,并且**命中多个不同值就返 null** —— 正文里出现
 * 「赞同 … 3 个理由」这类句子时宁可不采,也不往库里写一个错的数(与 `uniqueText` 同一条
 * 分寸:采到一个错数字比这次采不到严重得多,上层会拿它算趋势)。
 */
function metricByLabel(doc: Document, labels: string[]): string | null {
  // 扫**所有**元素:指标可能落在 span / div / p / a 里,写死几个标签名一定会漏 ——
  // 漏掉的那个若正好是「另一个数字」,本该判「命中多个不猜」的场景会被算成唯一的那个数。
  const candidates = [...doc.querySelectorAll<HTMLElement>("*")]
    .filter(visible)
    .map((el) => ({ el, text: (el.textContent ?? "").replace(/\s+/g, " ").trim() }))
    .filter(({ text }) => text.length > 0 && text.length <= 24 && labels.some((label) => text.includes(label)));
  // 只留**最内层**的:外层容器会把好几个指标串成一句话(「赞同 1.2 万123 条评论56 收藏」),
  // 从它身上抠出来的数是错的 —— 与 `zhihu-publish.ts` 里 `visibleLeaves` 同一个分寸
  const innermost = candidates.filter(({ el }) => !candidates.some((other) => other.el !== el && el.contains(other.el)));
  const values = [...new Set(innermost
    .map(({ text }) => text.match(/\d[\d,]*(?:\.\d+)?\s*(?:万|亿|[kKwW])?/)?.[0].replace(/\s+/g, "") ?? null)
    .filter((value): value is string => !!value))];
  if (values.length === 1) return values[0];
  if (values.length > 1) return null;
  // 一个数字都没有,但**控件上就这么写着** —— 那是知乎渲染「零」的方式:
  // 「赞同」不带数字 = 0 赞同,「添加评论」= 0 条评论(个数大于 0 时才会渲染出数字)。
  // 2026-09-23 实机:刚发布的文章就是这样,而采集据此报「没有可识别指标」,
  // 于是**一篇新文章永远采不到基线** —— 而这条链路存在的意义正是从 0 开始看它长起来。
  //
  // 只在**按钮**上这么推:正文里的「我赞同他的观点」也是「有标签没数字」,那不是 0。
  return innermost.some(({ el }) => el.matches("button, [role='button']")) ? "0" : null;
}

/**
 * 从指标文字里抠出**那个数**。
 *
 * 知乎的按钮上带标签(「赞同 1.2 万」),而 `parseVisibleCount` 只认纯数字(它拿整串去
 * 匹配 `^数字[万w]?$`)—— 直接喂原话会判成 missing,采集就报「没有可识别指标」。
 * 抠不出来时**原样交回去**:让它照旧判 missing,而不是自己编一个数。
 */
export function metricNumber(rawText: string | null): string | null {
  if (rawText === null) return null;
  return rawText.match(/\d[\d,]*(?:\.\d+)?\s*(?:万|亿|[kKwW])?/)?.[0].replace(/\s+/g, "") ?? rawText;
}

/**
 * 指标现场:可见按钮的「文字[class]」。
 *
 * ⚠️ **先挑带数字的,不能只取前几个** —— 知乎顶栏(搜索/消息/私信/头像/提问/创作)
 * 永远排在 DOM 最前面,取前 6 个会把正文动作栏整个挡掉。2026-09-23 实机就是这么被挡的:
 * 报出来的全是顶栏按钮,反倒让人以为「读错了页面」。
 *
 * 类名像指标控件的(div 形态的 `VoteButton` 之类)也一并带上。
 */
function describeButtons(doc: Document): string {
  const buttons = [...doc.querySelectorAll<HTMLElement>("button, [role='button']")].filter(visible);
  const withDigits = buttons.filter((el) => /\d/.test(el.textContent ?? ""));
  const byClass = [...doc.querySelectorAll<HTMLElement>('[class*="Vote" i], [class*="Collect" i], [class*="Comment" i]')].filter(visible);
  const picked = [...new Set([...withDigits, ...byClass])].slice(0, 8);
  // 一个带数字的都没有时**退回看前几个可见按钮**:那时「页面上是些什么按钮」本身就是答案
  // ——2026-09-23 实机就是靠这个看出「读到的其实是顶栏」的
  const shown = picked.length ? picked : buttons.slice(0, 6);
  if (!shown.length) return "（页面上没有可见按钮）";
  const items = shown.map((el) => `${buttonLabel(el)}[${classNames(el).join(".")}]`);
  return picked.length ? items.join(" / ") : `${items.join(" / ")}（共 ${buttons.length} 个可见按钮，都不含数字）`;
}

/**
 * 一个按钮「能读到的说法」,按可得性从强到弱。
 *
 * 2026-09-23 实机:收藏那个按钮在真实页面上是**空文字**(`（空）[SVGAnimatedString]`),
 * 报成这样没法行动 —— 而它未必真的没有说法,可能只是说法不在文字里。所以文字为空时
 * 依次看 `aria-label` / `title`,再退到里层 svg 的 class(知乎的图标按钮就是靠这个认的)。
 */
function buttonLabel(el: Element): string {
  const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
  if (text) return text.slice(0, 14);
  for (const name of ["aria-label", "title"]) {
    const value = (el.getAttribute(name) ?? "").replace(/\s+/g, " ").trim();
    if (value) return `${value.slice(0, 12)}(${name})`;
  }
  const icon = el.matches("svg") ? el : el.querySelector("svg");
  const [iconClass] = icon ? classNames(icon) : [];
  return iconClass ? `（图标）svg.${iconClass}` : "（空）";
}

/**
 * 元素的 class 列表(最多 3 个)。
 *
 * SVG 元素的 `className` 是 `SVGAnimatedString` 而不是字符串 —— `String()` 出来是
 * `[object SVGAnimatedString]`,报给人看等于没报。要取 `baseVal`。
 */
function classNames(el: Element): string[] {
  const raw: unknown = el.className;
  const value = typeof raw === "string" ? raw : String((raw as { baseVal?: unknown } | null)?.baseVal ?? "");
  return value.split(/\s+/).filter(Boolean).slice(0, 3);
}
