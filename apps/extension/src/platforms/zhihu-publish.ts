import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import type { PublishPageAdapter, PublishPageContext } from "./publish-page";
import { checkZhihuCover, uploadZhihuCover, waitForZhihuCoverInput, zhihuBodyMediaCount } from "./zhihu-cover";
import { waitForDom } from "./domWait";
import { materialSlots } from "../../../../packages/core/src/creative/materials/material-slots";

/**
 * 知乎的发布页面适配器(文章形态)。
 *
 * ## 已验证 vs 未验证(2026-09-22 实测)
 *
 * | 部分 | 状态 |
 * | --- | --- |
 * | 标题控件 | ✅ 实测 `textarea[placeholder="请输入标题（最多 100 个字）"]`(也印证了 100 字上限) |
 * | 正文编辑器 | ✅ 实测 `.DraftEditor-root [contenteditable="true"]`,是 **Draft.js** |
 * | 发布按钮 | ✅ 实测 `<button>发布</button>` 带 `Button--primary Button--blue`,旁边是「预览」 |
 * | **正文写入** | ✅ 实测:合成 `paste` 事件 Draft 认;`execCommand` 三套写法**全不认** |
 * | 正文图片粘贴 | ⚠️ 文件 paste 与平台图床替换已做前置核对，仍需真机验证 |
 * | 账号核对 | ✅ **已验证**(2026-09-23):真机上真的观察到了 `/api/v4/me`,拿到 slug |
 * | 标题/编辑器/发布按钮唯一性 | ✅ 已验证:各命中 1 个(发布按钮在空文章上正确禁用) |
 * | 提交判定 | ⚠️ **未验证** —— 要真发一篇才知道 |
 * | 列表核对 | ⚠️ **未验证** —— 地址已确认(见 `creatorTab.ts`),但**卡片结构看不到**:
 *   该账号此刻没有已发布的文章,实测列表是「暂无内容」,没有样本可依 |
 *
 * ## 为什么正文必须用合成 paste
 *
 * Draft.js 是**受控的 React 模型**:`execCommand('insertHTML')` 改的是 DOM,它不认 ——
 * 内容视觉上出现了,但**它内部模型里是空的**,而发布出去的正是那个模型。
 * 实测三种 `execCommand` 写法(`insertHTML` / `insertText` / `insertParagraph`)结果一致:
 * 块数恒为 1、知乎自己的字数统计只认到最后一行,敲一个键之后内容就被抹掉。
 * 合成 `ClipboardEvent('paste')` + `clipboardData` 则是 Draft **真的接纳**的:
 * 块数对、字数统计对、敲键之后内容还在。
 *
 * 所以写入方式是**每个平台各自实现**的,不是一套通吃 —— 小红书是 ProseMirror,吃
 * `insertHTML`;知乎是 Draft,吃 paste。
 */

const EDITOR_ORIGIN = "https://zhuanlan.zhihu.com";
const EDITOR_PATH = "/write";
const LIST_ORIGIN = "https://www.zhihu.com";
const LIST_PATH_PREFIX = "/creator/manage/creation";
/** 编辑器页在未登录/风控时会出现这些字样 */
const BLOCKED = /扫码登录|请先登录|安全验证|拖动滑块|验证码|登录后/;

function visible(element: Element): boolean {
  return element.getClientRects().length > 0;
}

function titleInput(doc: Document): HTMLTextAreaElement | null {
  const candidates = [...doc.querySelectorAll<HTMLTextAreaElement>('textarea[placeholder*="标题"], textarea.Input')].filter(visible);
  return candidates.length === 1 ? candidates[0] : null;
}

function editorOf(doc: Document): HTMLElement | null {
  const candidates = [...doc.querySelectorAll<HTMLElement>('.DraftEditor-root [contenteditable="true"], .public-DraftEditor-content')].filter(visible);
  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * 等「发布」按钮**从灰变亮** —— **有界**,与小红书那边同一个分寸
 * (`xiaohongshu-publish.ts` 的 `fillPublish` 等 `PublishButtonNotReady`)。
 *
 * 2026-09-23 实机:填写完成后 `check` 逐字核对全过(标题、正文都在页面上),可「发布」是灰的。
 * 两者同时成立只有一种解释 —— **知乎在保存草稿期间把「发布」灰掉**,而插件填完立刻就去点,
 * 正好撞进那个窗口。上次能发出去、这次发不出去,差的就是这几百毫秒。
 *
 * 等不到就把「一直是灰的」本身报出来(而不是「没找到按钮」)。它走的是 `fill` 这一步,
 * 也就是**在按下发布之前**:所以失败时 `committed` 还是 false,任务会停在「需要处理」,
 * 不写 submittedAt,队列里也不会出现一条需要先删掉才能重试的死任务。
 */
async function waitForPublishButton(doc: Document, timeout = 20_000) {
  // 等的是「按钮从灰变亮」—— 这里必须**事件驱动**:后台标签里定时器会被节流(隐藏满 5 分钟后
  // 约每分钟一次),250ms 轮询 + 20 秒预算在这种密度下跑不完,而按钮其实早亮了(见 `domWait`)
  try {
    await waitForDom(() => publishButton(doc), { root: doc, timeoutMs: timeout, what: "publish-button-pending" });
  } catch (error) {
    // 选择器/页面结构本身的错(检查函数抛的)原样抛出去,只把「等不到」翻成带现场的那句
    if (!(error instanceof Error) || error.message !== "publish-button-pending") throw error;
    const greyed = publishButtons(doc).find(isDisabled);
    throw new Error(greyed
      ? `知乎的「发布」按钮一直是灰的（${Math.round(timeout / 1000)} 秒内没亮${disabledHint(greyed)}），已停止；请手动发布这一篇`
      : "知乎编辑器里没出现可点的「发布」按钮，已停止；请手动发布这一篇");
  }
}

/** 页面上所有写着「发布」的按钮(可见的) */
function publishButtons(doc: Document): HTMLElement[] {
  return [...doc.querySelectorAll<HTMLElement>("button, [role='button']")]
    .filter(visible)
    .filter((el) => (el.textContent ?? "").trim() === "发布");
}

/** 「灰的」—— 原生 disabled 与 aria-disabled 都算(React 两种都用) */
function isDisabled(el: Element): boolean {
  return el.matches("[disabled], [aria-disabled='true']");
}

/**
 * 灰按钮旁边常写着**为什么点不了**(title / aria-label 里挂着「请先…」)。
 *
 * 有就带上 —— 省一轮「为什么是灰的」的来回:这一整轮 dogfooding 都是一句话看不出所以然,
 * 再让人跑一趟的成本比多截一段文本高得多。
 */
function disabledHint(button: HTMLElement): string {
  const hint = [button.getAttribute("title"), button.getAttribute("aria-label")]
    .map((text) => (text ?? "").replace(/\s+/g, " ").trim())
    .find((text) => text && text !== "发布");
  return hint ? `，页面提示「${hint}」` : "";
}

/**
 * 发布按钮 —— **按可见文字找,且要求唯一**。
 *
 * 页面上同时有「预览」和「发布」两个按钮;知乎的 class 名是 hash 化的
 * (`css-d0uhtl`),不可依赖。文字是这里唯一稳的锚点,但必须**唯一命中**:
 * 找到两个「发布」就停下来,而不是挑第一个 —— 点错按钮的代价是内容发到不该发的地方。
 *
 * **灰的按钮不算数**。`HTMLElement.click()` 打在 `disabled` 的元素上,浏览器根本不派发
 * 事件 —— 调用方那边 `.catch(() => {})` 又是为「导航中断」写的,于是**点了个寂寞却毫无
 * 声响**:插件继续等地址栏变化,等不到就报「未确认平台已接收提交」(2026-09-23 实机,
 * 文章其实停在未发布状态)。
 */
function publishButton(doc: Document): HTMLElement | null {
  const enabled = publishButtons(doc).filter((el) => !isDisabled(el));
  return enabled.length === 1 ? enabled[0] : null;
}

/**
 * 账号核对 —— **只有一条证据来源,拿不到就停**。
 *
 * 小红书那边有两条(DOM 里的创作者链接 + 页面接口观察),互相印证;知乎的编辑器页
 * **DOM 里没有任何指向自己主页的链接**(实测整页只有 `javascript:void(0)` 和
 * `//www.zhihu.com`),所以只剩「观察页面自己的 `/api/v4/me`」这一条。
 *
 * 只有一条证据时更要**fail closed**:拿不到就报错停下,而不是因为「没有反证」就放行 ——
 * 放行意味着可能发到另一个账号上,而那是不可撤销的。
 */
/**
 * 等登录身份就绪 —— **「还没到」不等于「没有」**。
 *
 * 身份来自页面自己发的 `/api/v4/me`,而 `prepare` 紧跟 `ready` 之后跑,那会儿响应
 * 可能还没回来。2026-09-23 实机:发布时页面跳转后补填那一轮,在新页上直接判了
 * 「尚未读取到知乎登录身份」—— 实测该页**确实会调**(一次加载 6 次),只是晚一拍。
 *
 * 有界等待(8 秒),等不到仍然走原来的报错 —— 那条报错本身是对的,只是不该在
 * 响应还在路上时就下结论。
 */
async function waitForIdentity(ctx: PublishPageContext, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!ctx.creatorId() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function verifyZhihuAccount(doc: Document, expected: string, ctx: PublishPageContext) {
  if (BLOCKED.test(doc.body.textContent ?? "")) throw new Error("请在浏览器完成登录或验证，再核对任务");
  const observed = ctx.creatorId();
  if (!observed) throw new Error("尚未读取到知乎登录身份；请确认已登录、刷新本页后从 Gravity 重新发起发布");
  if (observed !== expected) throw new Error("当前知乎账号与 Gravity 所选账号不一致，已停止发布");
}

/**
 * 写入正文 —— **合成 paste 事件**(见文件头的实测记录)。
 *
 * 用 DOM 建 `<p>` 再读 `innerHTML` 而不是拼字符串:正文里可能有 `&` / `<`,
 * 拼字符串会把它当标签解析,等于让内容里的字符变成标记。
 */
export function writeDraftText(doc: Document, editor: HTMLElement, text: string) {
  const container = doc.createElement("div");
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const paragraph = doc.createElement("p");
    if (line) paragraph.textContent = line;
    else paragraph.append(doc.createElement("br"));
    container.append(paragraph);
  }
  const data = new DataTransfer();
  data.setData("text/html", container.innerHTML);
  data.setData("text/plain", text);
  editor.focus();
  // **不看 dispatchEvent 的返回值**。
  //
  // 它返回 false 只表示事件被 `preventDefault()` 了 —— 而 Draft 处理粘贴时**本来就会
  // preventDefault**,那是正常行为。2026-09-23 实测:返回 false,而块数 3/3 完全正确、
  // 3 秒后内容仍在。原先拿它当「页面拒绝写入」,**把一条能走通的路拦死了**。
  //
  // 真正的校验在 `check` —— **读回正文比对**。反馈来自结果,不是来自调用方的返回值。
  editor.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
}

/** 把本机图片交给知乎编辑器自身的粘贴处理器，而不直接改受控 DOM。 */
async function pasteDraftImage(doc: Document, editor: HTMLElement, file: File, index: number) {
  const before = editor.querySelectorAll("img").length;
  const data = new DataTransfer();
  data.items.add(file);
  editor.focus();
  editor.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  try {
    await waitForDom(() => editor.querySelectorAll("img").length > before, {
      root: editor, timeoutMs: 20_000, what: "image-paste-not-accepted",
    });
  } catch {
    throw new Error(`知乎编辑器未接收第 ${index + 1} 张图片；已停止发布，请在浏览器手动插图后发布`);
  }
  // 临时 blob/data URL 只代表本地预览；等平台换成远端图片地址才继续提交。
  try {
    await waitForDom(() => {
      const image = editor.querySelectorAll<HTMLImageElement>("img")[before];
      return image && /^https:\/\//.test(image.src);
    }, { root: editor, timeoutMs: 30_000, what: "image-upload-not-finished" });
  } catch {
    throw new Error(`知乎第 ${index + 1} 张图片尚未确认上传完成；已停止发布，请在浏览器核对`);
  }
}

/** 素材位置与所选图片按正文顺序一一对应。 */
export async function writeDraftWithImages(doc: Document, editor: HTMLElement, body: string, files: File[]) {
  const slots = materialSlots(body);
  if (slots.length !== files.length) throw new Error("知乎正文素材位置与图片数量不一致，已停止发布");
  if (!slots.length) { writeDraftText(doc, editor, body); return; }
  let offset = 0;
  for (let index = 0; index < slots.length; index++) {
    const slot = slots[index]!;
    const part = body.slice(offset, slot.start);
    if (part) writeDraftText(doc, editor, part);
    await pasteDraftImage(doc, editor, files[index]!, index);
    offset = slot.end;
  }
  const tail = body.slice(offset);
  if (tail) writeDraftText(doc, editor, tail);
}

/** 读回正文:按 Draft 自己的块结构读,而不是 innerText —— 段落边界只有块结构说了算 */
export function readDraftText(editor: HTMLElement): string {
  return [...editor.querySelectorAll('[data-block="true"]')]
    .map((block) => (block.textContent ?? "").replace(/​/g, ""))
    .join("\n");
}

/** 同时核对文字与图片在 Draft 块中的先后次序，防止图片被平台挪到文末。 */
export function expectedDraftSequence(body: string): string[] {
  const sequence: string[] = [];
  let offset = 0;
  for (const slot of materialSlots(body)) {
    sequence.push(...body.slice(offset, slot.start).split("\n").map(line => line.trim()).filter(Boolean));
    sequence.push("<image>");
    offset = slot.end;
  }
  sequence.push(...body.slice(offset).split("\n").map(line => line.trim()).filter(Boolean));
  return sequence;
}

export function readDraftSequence(editor: HTMLElement): string[] {
  return [...editor.querySelectorAll('[data-block="true"]')].flatMap(block => {
    if (block.querySelector("img")) return ["<image>"];
    const text = (block.textContent ?? "").replace(/​/g, "").trim();
    return text ? [text] : [];
  });
}

function setDraftTitle(title: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(title, value);
  title.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * 草稿编辑页。
 *
 * 填完标题,知乎就会把草稿存下来并把地址从 `/write` 改成 `/p/<id>/edit` —— **同一份编辑器、
 * 同一套控件**,只是地址变了。
 */
const DRAFT_EDIT_PATH = /^\/p\/\d+\/edit\/?$/;

/** 知乎文章编辑器页(两个地址见上) */
export const zhihuEditorPage: PublishPageAdapter = {
  /**
   * **两个地址都认**:`/write`(新建)与 `/p/<id>/edit`(草稿已存)。
   *
   * 2026-09-23 实机:内容填完了、按钮也等亮了,提交那一步却报
   * 「当前页面不支持发布(https://zhuanlan.zhihu.com)」—— 因为地址这时已经变成
   * `/p/<id>/edit`,而**当时没有任何适配器认它**:`zhihuArticlePage` 只认 `/p/<id>` 本身
   * (`/edit` 是发布**前**的编辑页,故意排除)。于是点不动发布,文章一直停在草稿。
   *
   * 排除 `/edit` 的初衷是**别把编辑页当成「已发布」**,那条纪律没有变 —— 它守的位置在
   * `submissionDone`,不是这里。
   */
  matches: (origin, pathname) => origin === EDITOR_ORIGIN
    && (pathname.replace(/\/$/, "") === EDITOR_PATH || DRAFT_EDIT_PATH.test(pathname)),

  /**
   * 提交后跳到文章页 —— **2026-09-23 真机验证**。
   *
   * 实测点完「发布」后地址栏变成:
   *
   *     https://zhuanlan.zhihu.com/p/2086030032510755609?just_published=1
   *
   * 没有弹「发布设置」之类的中间弹窗,所以判据可以很简单。
   *
   * ⚠️ 但**别把「跳过去了」当成「发出去了」**:同一轮实测里,那个文章页的正文是一段
   * 知乎风控的 40362 报错(`您当前请求存在异常，暂时限制本次访问`)—— 而文章**确实发出去了**
   * (列表里有)。也就是说**页面内容不能用作判定依据**,URL 才是。
   *
   * ⚠️ **必须锚到 `/p/<id>` 本身**。原先写的是没锚的 `/^\/p\/\d+/`,在 `/p/<id>/edit`
   * 上同样为真 —— 而那个页面是**草稿**(`matches` 本来排除它,所以一直没暴露)。现在
   * 编辑器适配器把 `/edit` 收进来了,这里一松就会把「草稿存好了」当成「发出去了」。
   */
  submissionDone: (_doc, pathname) => /^\/p\/\d+\/?$/.test(pathname),

  async prepare(doc, command, ctx) {
    await waitForIdentity(ctx);
    verifyZhihuAccount(doc, command.expectedAccountId, ctx);
    if (materialSlots(command.body).length !== zhihuBodyMediaCount(command)) throw new Error("知乎正文素材位置与图片数量不一致，已停止发布");
    // 等到编辑器与标题框都就绪 —— 少一个都会在填写阶段报一个离题更远的错。
    // 超时(旧写法是 40×250ms 轮询)不在这里报:下面两行会**具体**说是哪一样没就绪。
    await waitForDom(() => titleInput(doc) && editorOf(doc), { root: doc, timeoutMs: 10_000, what: "editor-not-ready" }).catch(() => {});
    if (!titleInput(doc)) throw new Error("没找到知乎文章标题框(可能页面改版)；请手动发布这一篇");
    if (!editorOf(doc)) throw new Error("没找到知乎文章编辑器(可能页面改版)；请手动发布这一篇");
    if (command.articleCoverIndex !== undefined) await waitForZhihuCoverInput(doc);
  },

  async prime(doc, command, ctx) {
    verifyZhihuAccount(doc, command.expectedAccountId, ctx);
    const title = titleInput(doc);
    if (!title) throw new Error("没找到知乎文章标题框，无法建立图片草稿");
    if (title.value !== command.title) setDraftTitle(title, command.title);
  },

  async fill(doc, command, files, ctx) {
    verifyZhihuAccount(doc, command.expectedAccountId, ctx);
    const title = titleInput(doc);
    const editor = editorOf(doc);
    if (!title || !editor) throw new Error("知乎编辑器尚未就绪，已停止发布");
    // 用原型上的 setter 写 value:直接赋值 React 的受控 textarea 不会触发它的 onChange,
    // 表现是「标题填进去了但知乎自己不知道」
    if (title.value !== command.title) setDraftTitle(title, command.title);
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (files.length !== command.images.length) throw new Error("知乎发布素材传输不完整，已停止发布");
    const bodyCount = zhihuBodyMediaCount(command);
    await writeDraftWithImages(doc, editor, command.body, files.slice(0, bodyCount));
    if (command.articleCoverIndex !== undefined) await uploadZhihuCover(doc, command, files[command.articleCoverIndex]!);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await waitForPublishButton(doc);
  },

  check(doc, command, ctx) {
    verifyZhihuAccount(doc, command.expectedAccountId, ctx);
    checkZhihuCover(doc, command);
    const title = titleInput(doc);
    if (!title || title.value !== command.title) throw new Error("标题未正确保存，请检查页面标题或字数限制");
    const editor = editorOf(doc);
    const actual = editor ? readDraftText(editor) : "";
    const slots = materialSlots(command.body);
    const textMatches = slots.length
      ? JSON.stringify(readDraftSequence(editor!)) === JSON.stringify(expectedDraftSequence(command.body))
      : actual === command.body.replace(/\r\n?/g, "\n");
    const uploadedImages = editor?.querySelectorAll('img[src^="https://"]')?.length ?? 0;
    if (!textMatches || uploadedImages < slots.length || actual.includes("[素材")) {
      throw new Error(`正文编辑器内容未正确保存（预期 ${command.body.length} 字符，读取 ${actual.length} 字符），请检查段落或平台字数限制`);
    }
    const button = publishButton(doc);
    if (!button) {
      // 「按钮是灰的」和「没找到按钮」是两件完全不同的事,得分开说:
      // 前者点下去是**静默的**(浏览器不派发事件),用户只会看到「什么都没发生」,
      // 而后者才是页面改版。原先一律说「没找到」,把最需要解释的那种盖住了。
      const greyed = publishButtons(doc).find(isDisabled);
      throw new Error(greyed
        ? `知乎的「发布」按钮是灰的（不可点${disabledHint(greyed)}），已停止；请手动发布这一篇`
        : "没找到唯一可用的「发布」按钮，已停止（避免点错）；请手动发布这一篇");
    }
    return button;
  },

  /**
   * 编辑器页上不做回执核对 —— 提交完成后 `background/publishing.ts` 会把标签页导航到
   * 作品列表,由 `zhihuArticleListPage` 接手。这里返回 `pending` 让编排层继续等。
   *
   * **理由写 `elsewhere` 而不是 `identity`**:编排层会把 `identity` 翻译成「当前账号身份
   * 尚未就绪」,而这页跟身份没关系 —— 它只是还没跳到该核对的那一页。2026-09-23 实机:
   * 标签页停在编辑器上时,用户看到的就是那句找不出所以然的「身份尚未就绪」。
   */
  async inspect() {
    return { pending: "elsewhere" as const, detail: "标签页还停在知乎编辑器（zhuanlan.zhihu.com/write）" };
  },
};

/**
 * 已发布文章页(`/p/<id>`)—— 只用来**确认提交被平台接收了**。
 *
 * 提交后知乎就跳到这里(`?just_published=1`),而**原先没有任何适配器认它**:
 * 编辑器适配器只认 `/write`,列表适配器只认 `www.zhihu.com/creator/...`。
 * 于是 `page("submission")` 直接抛「当前页面不支持发布」,被上层的 `try/catch` 吞掉,
 * 30 次轮询全落空 → 报「未确认平台已接收提交」(2026-09-23 实机)。
 *
 * **只看 URL,不看页面内容**:实测这个页面会被知乎风控挡住(40362),但地址栏是对的 ——
 * 而「平台接收了提交」这件事,地址栏就是证据。
 *
 * ⚠️ 只认 `/p/<id>` **本身**,不认 `/p/<id>/edit`:后者是发布**前**的编辑页
 * (填标题时从 `/write` 跳过去的就是它),把它算成「已提交」就是误报成功。
 */
export const zhihuArticlePage: PublishPageAdapter = {
  matches: (origin, pathname) => origin === EDITOR_ORIGIN && /^\/p\/\d+\/?$/.test(pathname),
  submissionDone: () => true,
  async prepare() { throw new Error("这是已发布的作品页，不能在这里发布"); },
  async fill() { throw new Error("这是已发布的作品页，不能在这里填写"); },
  check() { throw new Error("这是已发布的作品页，不能在这里发布"); },
  /** 同编辑器页:这一页只能证明「提交被接收了」,证明不了「列表里是已发布」—— 核对交给列表页 */
  async inspect() {
    return { pending: "elsewhere" as const, detail: "标签页停在刚发布的作品页（/p/<id>），还没到创作中心的内容管理" };
  },
};

/**
 * 核对不上时**把看到的带出去**。
 *
 * 「没找到唯一匹配的平台结果」这句对用户和排查都没用 —— 要知道的是:列表是空的
 * (没加载完 / 没登录)、还是标题对不上(列表里那几条长什么样)、还是匹配到了多条。
 * 与 `xiaohongshu-publish.ts` 里 `queryUnique` 失败时 dump 命中数是同一个分寸。
 *
 * 长度要克制:服务端只留 240 字(`extensionPublishRepo`),证据太长会把结论挤掉。
 */
function describeListMiss(doc: Document, links: HTMLAnchorElement[], ids: number, matched: number, title: string): string {
  if (ids > 1) return `列表里有 ${ids} 条作品都包含标题「${short(title)}」，无法确定是哪一条`;
  // 这里只加「；」不加括号:外层 `inspectFailureMessage` 已经包了一层,套两层括号读起来像迷宫
  if (!links.length) {
    const lead = "列表上没有任何作品链接；";
    return lead + pageState(doc, EVIDENCE_BUDGET - lead.length);
  }
  if (matched) return `匹配到标题「${short(title)}」的链接读不出作品 ID，页面结构可能变了`;
  const seen = [...new Set(links.map((link) => short(link.textContent ?? "")).filter(Boolean))].slice(0, 2);
  return `列表里 ${links.length} 条作品都不包含标题「${short(title)}」，看到的是 ${seen.map((text) => `「${text}」`).join("、") || "（空文字链接）"}`;
}

/**
 * 「一个作品链接都没有」的现场 —— 空列表有好几种原因,每种要处理的事完全不同。
 *
 * 2026-09-23 实机就卡在这一句上:插件只说「没有任何作品链接」,而那个页面到底是登录页、
 * 风控页、还是列表结构变了,谁也不知道,只能再猜一轮。所以把页面**自己**的样子带出去:
 *
 * - `?type=article` 还在不在 —— 这是唯一一个「页面是对的但落在别的页签上」的已知坑
 *   (见 `creatorTab.ts` 里那条注释),丢掉它表现正好就是「空列表」;
 * - 标题 + 链接总数 + 两个 href 样例 —— 一眼能认出是登录页、风控页还是改版了;
 * - 有没有登录/风控字样 —— 这两种得用户自己去浏览器处理,不该让插件报成「核对不到」。
 */
/**
 * 证据的**总预算**(字符,含这一句自己的开头)。
 *
 * 整条消息有 240 字硬上限(服务端 `slice(0, 240)`,而且**从结尾截**),固定部分是
 * `[插件 x.y.z] ` + 落点 + 结论句 + 结尾那句「不要重新发布…」≈ 135 字,剩下的都归证据。
 * 证据超了不会报错,只会把那句最要紧的警告挤掉 —— 所以**按预算加,加不下就不加**。
 *
 * (2026-09-23:加上落点与页面现场之后第一次顶到上限,是 `publishing.test.ts` 里
 * 「证据再多也不能把「不要重新发布」挤出 240 字上限」那条抓出来的。)
 */
const EVIDENCE_BUDGET = 105;

function pageState(doc: Document, budget: number): string {
  const anchors = [...doc.querySelectorAll<HTMLAnchorElement>("a[href]")];
  // **作品链接按原始选择器单独数一遍**:`links` 是已经过 `visible()` 过滤的,
  // 「一个都没有」到底是**页面没渲染**,还是**渲染了但被判成不可见」—— 这两种的修法完全
  // 不同(改选择器 vs 改可见性判据),光看过滤后的数分不出来(2026-09-23 实机)。
  const works = [...doc.querySelectorAll<HTMLAnchorElement>('a[href*="/p/"]')];
  const visibleWorks = works.filter((anchor) => anchor.getClientRects().length > 0).length;
  const samples = [...new Set(anchors.map((anchor) => short(anchor.getAttribute("href") ?? "", 24)))].slice(0, 2).filter(Boolean);
  const body = ((doc.body as HTMLElement | null)?.innerText || doc.body?.textContent || "").replace(/\s+/g, " ").trim();
  // 命中词要**报出来**:登录、风控、入驻三件事的处理方式完全不同,而它们原先被一个正则
  // 揉成了一句话,等于没报(2026-09-23 实机)
  const blocked = body.match(/扫码登录|请先登录|登录后|验证码|安全验证|异常|入驻/)?.[0];
  const frames = doc.querySelectorAll("iframe").length;
  // 按「认得出这一页是什么」排优先级;每一项都是独立的,加不下就跳过它 ——
  // 后面的短项(比如「命中「登录」」)仍然有机会进来。标题不报:正文开头已经把它盖住了。
  const fields = [
    `?type=article ${doc.location?.search.includes("type=article") ? "还在" : "**不在了**"}`,
    `/p/ 链接 ${visibleWorks} 可见/${works.length} 总数`,
    `正文开头「${short(body, 30)}」`,
    blocked ? `命中「${blocked}」` : "",
    `共 ${anchors.length} 个链接${samples.length ? `，如 ${samples.join("、")}` : ""}`,
    frames ? `iframe ${frames} 个` : "",
  ].filter(Boolean);
  const kept: string[] = [];
  for (const field of fields) if ([...kept, field].join("；").length <= budget) kept.push(field);
  return kept.join("；");
}

/** 证据里的长文本要截断 —— 一条标题几十个字,两条就把整句话挤没了 */
function short(text: string, limit = 20): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean;
}

/** 知乎作品列表页(创作中心的内容管理)—— 只做回执核对 */
export const zhihuArticleListPage: PublishPageAdapter = {
  matches: (origin, pathname) => origin === LIST_ORIGIN && pathname.startsWith(LIST_PATH_PREFIX),

  submissionDone: () => false,

  async prepare() {
    throw new Error("这是作品列表页，不能在这里发布");
  },
  async fill() {
    throw new Error("这是作品列表页，不能在这里填写");
  },
  check() {
    throw new Error("这是作品列表页，不能在这里发布");
  },

  /**
   * 2026-09-23 真机验证过一次发布,**抓到一个 bug**:原先要求条目的文字与标题**精确相等**,
   * 而实测列表里那行 `<a>` 的文字是:
   *
   *     文章【测试】自动化发布链路验证，稍后删除发布于 1 分钟前
   *     ^^^^                                  ^^^^^^^^^^^^^^^^
   *     类型徽章                              时间,两者都在 <a> 里面
   *
   * 所以精确相等**永远匹配不上**,核对会一直返 `pending` —— 表现是「发布成功了但
   * Gravity 一直说没确认」。改成按标题**包含**匹配。
   *
   * 宽松匹配的代价用**唯一性**兜住:命中多条(或标题是别人标题的子串)时 ids 会多于 1,
   * 那时返 `pending` 而不是挑一个。仍然**不猜、不把「页面上有动静」当成发布成功**。
   */
  async inspect(doc, command) {
    const links = [...doc.querySelectorAll<HTMLAnchorElement>('a[href*="/p/"]')].filter(visible);
    const title = command.title.trim();
    const matched = links.filter((a) => (a.textContent ?? "").includes(title));
    const ids = [...new Set(matched.map((a) => a.href.match(/\/p\/(\d+)/)?.[1]).filter((id): id is string => !!id))];
    // 对不上要说清是「列表空」「标题不符」还是「匹配到多条」—— 原先这三种共用 `identity`,
    // 报给用户的是「当前账号身份尚未就绪」(2026-09-23 实机:与现场毫不相干)。
    if (ids.length !== 1) return { pending: "no-match" as const, detail: describeListMiss(doc, links, ids.length, matched.length, title) };
    return { phase: "published" as const, noteUrl: `https://zhuanlan.zhihu.com/p/${ids[0]}`, message: "已发布" };
  },
};

/** 供测试与调用方复用 */
export const ZHIHU_PUBLISH = { EDITOR_ORIGIN, EDITOR_PATH, LIST_ORIGIN, LIST_PATH_PREFIX } as const;

export type { PublishCommand };
