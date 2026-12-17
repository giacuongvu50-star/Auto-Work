// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectedDraftSequence, readDraftSequence, readDraftText, writeDraftText, writeDraftWithImages, zhihuArticleListPage, zhihuArticlePage, zhihuEditorPage } from "./zhihu-publish";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import type { PublishPageContext } from "./publish-page";

/** 列表页的核对不碰身份,给一个「读不到」的上下文就够 —— 用不着假装读到了谁 */
const noIdentity: PublishPageContext = { creatorId: () => null };

/**
 * 知乎发布适配 —— 只测**能在 jsdom 里复现**的那部分。
 *
 * 选择器与提交时序都要真机验证,这里测的是三条**纯逻辑**的约定:正文怎么读、
 * 怎么写、以及适配器认哪些页面。
 */

describe("readDraftText(按 Draft 的块结构读)", () => {
  it("一块一行,零宽字符不算内容", () => {
    document.body.innerHTML = `
      <div class="public-DraftEditor-content">
        <div data-block="true"><div><span>第一段</span></div></div>
        <div data-block="true"><div><span></span></div></div>
        <div data-block="true"><div><span>第三段</span></div></div>
      </div>`;
    // Draft 的空块里有个零宽字符,不剔掉的话「空段落」会被读成一个看不见的字符的行
    document.querySelectorAll('[data-block="true"]')[1].querySelector("span")!.textContent = "​";
    const editor = document.querySelector(".public-DraftEditor-content") as HTMLElement;
    // 空块 → 空行,所以是「第一段\n\n第三段」
    expect(readDraftText(editor)).toBe("第一段\n\n第三段");
  });

  it("不用 innerText —— 段落边界只有块结构说了算", () => {
    // Draft 的每个块内部还有一层 div/span 包裹;innerText 会把它们按渲染换行拼起来,
    // 而渲染换行和「块边界」不是一回事(实测里 innerText 只给单换行)
    document.body.innerHTML = `<div class="public-DraftEditor-content"><div data-block="true"><div><span>甲</span></div></div><div data-block="true"><div><span>乙</span></div></div></div>`;
    const editor = document.querySelector(".public-DraftEditor-content") as HTMLElement;
    expect(readDraftText(editor)).toBe("甲\n乙");
  });
});

describe("writeDraftText(合成 paste)", () => {
  /** jsdom 的 DataTransfer 能力不全,这里给一个够用的替身,只关心 setData 收到了什么 */
  class FakeDataTransfer {
    data: Record<string, string> = {};
    setData(type: string, value: string) { this.data[type] = value; }
  }
  let captured: { type: string; clipboardData: FakeDataTransfer } | null = null;

  beforeEach(() => {
    captured = null;
    vi.stubGlobal("DataTransfer", FakeDataTransfer);
    vi.stubGlobal("ClipboardEvent", class {
      type: string;
      clipboardData: FakeDataTransfer;
      constructor(type: string, init: { clipboardData: FakeDataTransfer }) {
        this.type = type;
        this.clipboardData = init.clipboardData;
      }
    });
    document.body.innerHTML = `<div class="public-DraftEditor-content" contenteditable="true"></div>`;
    const editor = document.querySelector(".public-DraftEditor-content")!;
    vi.spyOn(editor, "dispatchEvent").mockImplementation(((event: Event) => {
      captured = event as unknown as { type: string; clipboardData: FakeDataTransfer };
      return true;
    }) as typeof editor.dispatchEvent);
  });
  afterEach(() => vi.unstubAllGlobals());

  function write(body: string) {
    writeDraftText(document, document.querySelector(".public-DraftEditor-content") as HTMLElement, body);
    return captured!;
  }

  /**
   * 这条锁的是一个**实测结论**,不是实现细节。
   *
   * 2026-09-22 在真实知乎编辑器上跑了三种 `execCommand` 写法(insertHTML / insertText /
   * insertParagraph):Draft.js 全部不认 —— 块数恒为 1、知乎自己的字数统计只认到最后一行、
   * 敲一个键内容就被抹掉。原因是 Draft 是受控的 React 模型,`execCommand` 改的是 DOM,
   * 它内部模型没动,而**发布出去的正是那个模型**。
   *
   * 合成 paste 事件则被 Draft 真正接纳(块数/字数统计都对,敲键后内容还在)。
   * 所以这里钉住「走的是 paste,不是 execCommand」—— 后人若图省事改回去,这条会红。
   */
  it("发的是 paste 事件,而不是 execCommand", () => {
    const execCommand = vi.fn();
    (document as unknown as { execCommand: unknown }).execCommand = execCommand;
    const event = write("第一段\n第二段");
    expect(event.type).toBe("paste");
    expect(execCommand).not.toHaveBeenCalled();
  });

  it("每行一个 <p>,空行给 <br>", () => {
    expect(write("甲\n\n乙").clipboardData.data["text/html"]).toBe("<p>甲</p><p><br></p><p>乙</p>");
  });

  it("正文里的尖括号当文字,不当标签", () => {
    // 我们的内容是用户/模型生成的,里面完全可能出现 < 与 &;
    // 拼字符串会被浏览器解析成标记,等于让内容里的字符变成结构
    expect(write("<b>不是标签</b> & 这个").clipboardData.data["text/html"]).toBe("<p>&lt;b&gt;不是标签&lt;/b&gt; &amp; 这个</p>");
  });

  /**
   * `dispatchEvent` 返回 false **不算失败**。
   *
   * 它返回 false 只表示事件被 `preventDefault()` 了 —— 而 Draft 处理粘贴时本来就会
   * preventDefault。2026-09-23 实测:返回 false,而块数 3/3 完全正确、3 秒后内容仍在。
   * 原先拿它当「页面拒绝写入」,**把一条能走通的路拦死了**(用户实际就撞上了这个)。
   *
   * 真正的校验在 `check` 的**读回比对** —— 反馈来自结果,不是来自调用方的返回值。
   */
  it("dispatchEvent 返回 false 时不报错(实测它本来就是 false)", () => {
    const editor = document.querySelector(".public-DraftEditor-content") as HTMLElement;
    vi.spyOn(editor, "dispatchEvent").mockReturnValue(false);
    expect(() => writeDraftText(document, editor, "正文")).not.toThrow();
  });
});

it("知乎按素材位置顺序粘贴文字与图片", async () => {
  const steps: string[] = [];
  class FakeDataTransfer {
    data: Record<string, string> = {};
    files: File[] = [];
    items = { add: (file: File) => { this.files.push(file); } };
    setData(type: string, value: string) { this.data[type] = value; }
  }
  class FakeClipboardEvent extends Event {
    clipboardData: FakeDataTransfer;
    constructor(type: string, init: { clipboardData: FakeDataTransfer }) {
      super(type, { bubbles: true, cancelable: true });
      this.clipboardData = init.clipboardData;
    }
  }
  vi.stubGlobal("DataTransfer", FakeDataTransfer);
  vi.stubGlobal("ClipboardEvent", FakeClipboardEvent);
  const editor = document.createElement("div");
  editor.contentEditable = "true";
  document.body.append(editor);
  editor.addEventListener("paste", (event) => {
    const data = (event as FakeClipboardEvent).clipboardData;
    if (data.files.length) {
      steps.push(`image:${data.files[0]!.name}`);
      const img = document.createElement("img");
      img.src = `https://pic.zhimg.com/${data.files[0]!.name}`;
      editor.append(img);
    } else steps.push(`text:${data.data["text/plain"]}`);
  });
  try {
    await writeDraftWithImages(document, editor, "甲\n[素材:步骤]\n乙\n[素材：结果]\n丙", [
      new File(["one"], "one.png", { type: "image/png" }),
      new File(["two"], "two.png", { type: "image/png" }),
    ]);
    expect(steps).toEqual(["text:甲\n", "image:one.png", "text:\n乙\n", "image:two.png", "text:\n丙"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("核对 Draft 块顺序，图片被挪到文末时拒绝发布", () => {
  const body = "开头\n[素材:步骤图]\n结尾";
  const editor = document.createElement("div");
  editor.innerHTML = '<div data-block="true">开头</div><div data-block="true">结尾</div><div data-block="true"><img src="https://pic.zhimg.com/a.png"></div>';
  expect(expectedDraftSequence(body)).toEqual(["开头", "<image>", "结尾"]);
  expect(readDraftSequence(editor)).toEqual(["开头", "结尾", "<image>"]);
  expect(readDraftSequence(editor)).not.toEqual(expectedDraftSequence(body));
});

describe("适配器认哪些页面", () => {
  /**
   * 编辑器有**两个地址**。
   *
   * 填完标题,知乎就把草稿存下来并把地址从 `/write` 改成 `/p/<id>/edit` —— 同一份编辑器、
   * 同一套控件。原先只认 `/write`,于是提交那一步直接报「当前页面不支持发布
   * (https://zhuanlan.zhihu.com)」,而那时内容已经填好、按钮也等亮了,文章就一直停在草稿
   * (2026-09-23 实机)。
   */
  it("编辑器页认 /write 与草稿编辑页 /p/<id>/edit", () => {
    expect(zhihuEditorPage.matches("https://zhuanlan.zhihu.com", "/write")).toBe(true);
    expect(zhihuEditorPage.matches("https://zhuanlan.zhihu.com", "/write/")).toBe(true);
    expect(zhihuEditorPage.matches("https://zhuanlan.zhihu.com", "/p/2086030032510755609/edit")).toBe(true);
    expect(zhihuEditorPage.matches("https://zhuanlan.zhihu.com", "/p/2086030032510755609/edit/")).toBe(true);
    // 已发布的作品页交给 `zhihuArticlePage`(它的 submissionDone 恒为 true),这里不能抢
    expect(zhihuEditorPage.matches("https://zhuanlan.zhihu.com", "/p/2086030032510755609")).toBe(false);
    expect(zhihuEditorPage.matches("https://www.zhihu.com", "/write")).toBe(false);
  });

  /**
   * `www.zhihu.com` 下**不能**整站匹配 —— 知乎的内容页、问题页全在这个域下。
   * 整站匹配会让 `PUBLISH_READY` 在任何知乎页面上回 true,插件以为自己站在能发布的
   * 页面上,然后在填写阶段报一个离题很远的错。
   */
  it("作品列表页只认创作中心的内容管理,不认普通内容页", () => {
    expect(zhihuArticleListPage.matches("https://www.zhihu.com", "/creator/manage/creation/all")).toBe(true);
    expect(zhihuArticleListPage.matches("https://www.zhihu.com", "/question/123/answer/456")).toBe(false);
    expect(zhihuArticleListPage.matches("https://zhuanlan.zhihu.com", "/creator/manage/creation/all")).toBe(false);
  });

  /**
   * 提交后知乎跳到 `/p/<id>?just_published=1`,而**原先没有任何适配器认它** ——
   * `submissionDone` 写在只认 `/write` 的编辑器适配器上,于是 30 次轮询全落空,
   * 报「未确认平台已接收提交」(2026-09-23 实机)。
   */
  it("已发布文章页认 URL,并确认提交已被接收", () => {
    expect(zhihuArticlePage.matches("https://zhuanlan.zhihu.com", "/p/2086030032510755609")).toBe(true);
    expect(zhihuArticlePage.matches("https://zhuanlan.zhihu.com", "/p/2086030032510755609/")).toBe(true);
    expect(zhihuArticlePage.submissionDone(document, "/p/2086030032510755609")).toBe(true);
  });

  /**
   * **不能把编辑页算成「已提交」** —— 那正是误报成功。
   *
   * 填标题时页面会从 `/write` 跳到 `/p/<id>/edit`,那时**还没点发布**;
   * 如果这里认了 `/edit`,提交后的第一次轮询就会立刻回 true,用户以为发出去了。
   */
  it("编辑页(/p/<id>/edit)不算已提交", () => {
    expect(zhihuArticlePage.matches("https://zhuanlan.zhihu.com", "/p/2086030032510755609/edit")).toBe(false);
  });

  /**
   * **认页 ≠ 认「已提交」**。
   *
   * 编辑器适配器现在收下 `/p/<id>/edit` 了(不认它就没法在草稿页点发布),而它的
   * `submissionDone` 原先写的是**没锚的** `/^\/p\/\d+/` —— 在这一页上同样为真。
   * 那样一松,「草稿存好了」就会被当成「平台已接收提交」,直接误报成功。
   */
  it("收下草稿编辑页之后，它仍然不算「已提交」", () => {
    expect(zhihuEditorPage.matches("https://zhuanlan.zhihu.com", "/p/2086030032510755609/edit")).toBe(true);
    expect(zhihuEditorPage.submissionDone(document, "/p/2086030032510755609/edit")).toBe(false);
    expect(zhihuEditorPage.submissionDone(document, "/write")).toBe(false);
  });

  it("列表页上不允许发布/填写,只能核对", async () => {
    // 列表页只实现 inspect —— 其它动作必须明确报错,而不是在错误的页面上跑发布逻辑
    await expect(zhihuArticleListPage.prepare()).rejects.toThrow();
    await expect(zhihuArticleListPage.fill()).rejects.toThrow();
    expect(() => zhihuArticleListPage.check()).toThrow();
  });
});

/**
 * 发布按钮。
 *
 * 2026-09-23 实机:文章停在未发布状态,而插件一路走到核对、只说「找不到那篇」。
 * 一条现实的路径是 —— 按钮是灰的,`click()` 打在 `disabled` 上浏览器**根本不派发事件**,
 * 调用方那边 `.catch(() => {})` 又是给「导航中断」写的,于是点了个寂寞却毫无声响。
 * 所以:**灰按钮不许点,而且要说清是「灰的」而不是「没找到」**。
 */
describe("发布按钮", () => {
  const command = {
    jobId: "j", executionId: "e", channel: "zhihu", expectedAccountId: "someone",
    title: "自动化发布链路验证", body: "正文", images: [],
  } as unknown as PublishCommand;
  const ctx: PublishPageContext = { creatorId: () => command.expectedAccountId };

  function editor(doc: string) {
    document.body.innerHTML = `<textarea placeholder="请输入标题（最多 100 个字）">${command.title}</textarea>
      <div class="DraftEditor-root"><div class="public-DraftEditor-content" contenteditable="true"><div data-block="true"><div><span>${command.body}</span></div></div></div></div>
      <button>预览</button>${doc}`;
  }
  beforeEach(() => { vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList); });
  afterEach(() => vi.restoreAllMocks());

  it("标题正文都对、按钮可点 → 返回那个按钮(仍然不点)", () => {
    editor("<button>发布</button>");
    expect(zhihuEditorPage.check(document, command, ctx).textContent).toBe("发布");
  });

  it("知乎图片若落在文末则停在提交前，位于指定段落之间才放行", () => {
    const rich = { ...command, body: "开头\n[素材:步骤图]\n结尾", images: [{ name: "a.png", mime: "image/png", size: 12 }] };
    const image = '<div data-block="true"><img src="https://pic.zhimg.com/a.png"></div>';
    const start = '<div data-block="true">开头</div>';
    const end = '<div data-block="true">结尾</div>';
    const markup = (blocks: string) => `<textarea placeholder="请输入标题（最多 100 个字）">${command.title}</textarea><div class="DraftEditor-root"><div class="public-DraftEditor-content" contenteditable="true">${blocks}</div></div><button>发布</button>`;
    document.body.innerHTML = markup(start + end + image);
    expect(() => zhihuEditorPage.check(document, rich, ctx)).toThrow("正文编辑器内容未正确保存");
    document.body.innerHTML = markup(start + image + end);
    expect(zhihuEditorPage.check(document, rich, ctx).textContent).toBe("发布");
  });

  it("按钮是灰的就说「是灰的」，不能说成「没找到」", () => {
    editor("<button disabled>发布</button>");
    expect(() => zhihuEditorPage.check(document, command, ctx)).toThrow("「发布」按钮是灰的");
  });

  /** 灰的理由往往就挂在按钮上 —— 带上它,省一轮「为什么灰」的来回 */
  it("灰按钮上挂着的提示要一起带出来", () => {
    editor('<button disabled title="正文不能为空">发布</button>');
    expect(() => zhihuEditorPage.check(document, command, ctx)).toThrow("页面提示「正文不能为空」");
  });

  it("按钮是 aria-disabled 也算灰的(React 两种都用)", () => {
    editor('<button aria-disabled="true">发布</button>');
    expect(() => zhihuEditorPage.check(document, command, ctx)).toThrow("是灰的");
  });

  it("真找不到唯一按钮时仍然说「没找到」", () => {
    editor("<button>预览</button>");
    expect(() => zhihuEditorPage.check(document, command, ctx)).toThrow("没找到唯一可用的「发布」按钮");
  });

  /**
   * 填完**要等按钮亮**。
   *
   * 2026-09-23 实机:`check` 逐字核对全过(标题、正文都在),「发布」却是灰的 —— 知乎在
   * 保存草稿期间会灰掉它,而插件填完立刻就去点。等这几百毫秒,就够它亮了。
   */
  describe("填完等「发布」按钮亮", () => {
    // jsdom 没有 DataTransfer / ClipboardEvent;而 `writeDraftText` 会真的
    // `dispatchEvent(new ClipboardEvent(...))` —— 替身得是**真的 Event**,
    // 否则 jsdom 会以「不是 Event」拒绝派发
    class FakeDataTransfer { setData() {} }
    class FakeClipboardEvent extends Event {
      constructor(type: string, init?: EventInit) { super(type, init); }
    }
    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal("DataTransfer", FakeDataTransfer);
      vi.stubGlobal("ClipboardEvent", FakeClipboardEvent);
    });
    afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

    it("灰的会一直等到它亮", async () => {
      editor("<button disabled>发布</button>");
      const pending = zhihuEditorPage.fill(document, command, [], ctx);
      await vi.advanceTimersByTimeAsync(1000);
      // 知乎存完草稿,按钮亮了(注意别拿成旁边那个「预览」)
      [...document.querySelectorAll("button")].find((b) => b.textContent === "发布")!.removeAttribute("disabled");
      await vi.advanceTimersByTimeAsync(500);
      await expect(pending).resolves.toBeUndefined();
    });

    it("一直不亮就有界退出，并且说「一直是灰的」而不是「没找到」", async () => {
      editor("<button disabled>发布</button>");
      const pending = zhihuEditorPage.fill(document, command, [], ctx);
      const rejected = expect(pending).rejects.toThrow("「发布」按钮一直是灰的");
      await vi.advanceTimersByTimeAsync(21_000);
      await rejected;
    });
  });
});

/**
 * 列表页「没核对上」的四种现场,原先**共用同一个 `pending: 'identity'`**。
 *
 * 编排层拿到那个值只能说一句「当前账号身份尚未就绪」—— 2026-09-23 实机,用户看到的
 * 就是这句,而去查身份什么也查不到:真正的情况是列表里没有这篇文章。
 * 这里锁的是「每一句都说得出口」:空列表、标题不符、读过一条别人的、匹配到多条。
 */
describe("列表页核对 —— 对不上时要说清是哪种对不上", () => {
  const command = {
    jobId: "j", executionId: "e", channel: "zhihu", expectedAccountId: "whoever",
    title: "自动化发布链路验证", body: "正文", images: [],
  } as unknown as PublishCommand;
  const card = (id: string, text: string) => `<a href="https://zhuanlan.zhihu.com/p/${id}">${text}</a>`;

  beforeEach(() => {
    // jsdom 没有布局,`visible()` 靠 getClientRects 判可见 —— 不桩它则什么都读不到
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
  });
  afterEach(() => vi.restoreAllMocks());

  it("唯一命中才报发布成功", async () => {
    document.body.innerHTML = card("111", "自动化发布链路验证") + card("222", "别的文章");
    expect(await zhihuArticleListPage.inspect(document, command, noIdentity))
      .toEqual({ phase: "published", noteUrl: "https://zhuanlan.zhihu.com/p/111", message: "已发布" });
  });

  it("标题对不上时把列表里看到的带出去", async () => {
    document.body.innerHTML = card("111", "文章【测试】第一篇") + card("222", "第二篇");
    expect(await zhihuArticleListPage.inspect(document, command, noIdentity)).toEqual({
      pending: "no-match",
      detail: "列表里 2 条作品都不包含标题「自动化发布链路验证」，看到的是 「文章【测试】第一篇」、「第二篇」",
    });
  });

  /**
   * 2026-09-23 实机就卡在这一条上:插件只说「没有任何作品链接」,而那个页面到底是登录页、
   * 风控页、还是列表改版了,谁也看不出来,只能再猜一轮。空列表有四种可能,处理方式各不相同
   * (`?type=article` 丢了 / 没登录 / 风控 / 结构变了),所以现场必须跟着出来。
   */
  it("列表是空的要把页面自己的样子说全", async () => {
    document.body.innerHTML = `<div>暂无内容</div>\n<a href="/creator/manage/creation/all">全部</a>`;
    expect(await zhihuArticleListPage.inspect(document, command, noIdentity)).toEqual({
      pending: "no-match",
      // href 截到 24 字:`?type=article` 在不在 + /p/ 链接计数 + 正文开头 + 链接样例,
      // 已经够认出这是「没渲染」还是「渲染了但被判成不可见」
      detail: "列表上没有任何作品链接；?type=article **不在了**；/p/ 链接 0 可见/0 总数；正文开头「暂无内容 全部」；共 1 个链接，如 /creator/manage/creation…",
    });
  });

  /**
   * 「一个 `/p/` 链接都没有」有两种:页面没渲染,还是渲染了却被 `visible()` 判成不可见。
   * 这两种的修法完全不同(改选择器 vs 改可见性判据),所以计数要**按原始选择器单独数一遍**。
   */
  it("链接存在但被判成不可见时要看得出来 —— 这是两种不同的故障", async () => {
    document.body.innerHTML = `<a href="/p/2086030032510755609">文章标题 发布于 1 分钟前</a>`;
    // 上面那句 beforeEach 让所有元素都「可见」,这里把作品链接单独按回不可见
    const link = document.querySelector<HTMLAnchorElement>('a[href*="/p/"]')!;
    vi.spyOn(link, "getClientRects").mockReturnValue({ length: 0 } as DOMRectList);
    const detail = (await zhihuArticleListPage.inspect(document, command, noIdentity) as { detail: string }).detail;
    expect(detail).toContain("/p/ 链接 0 可见/1 总数");
  });

  it("登录 / 风控 / 入驻引导页要把命中的那个词报出来", async () => {
    document.body.innerHTML = `<div>请先登录后查看创作中心</div>`;
    const detail = (await zhihuArticleListPage.inspect(document, command, noIdentity) as { detail: string }).detail;
    // 三个词的处理方式完全不同,揉成一句「有登录/风控/入驻字样」等于没报
    expect(detail).toContain("命中「请先登录」");
    expect(detail).toContain("正文开头「请先登录后查看创作中心」");
  });

  it("匹配到多条时不挑一条，说清有几条", async () => {
    document.body.innerHTML = card("111", "自动化发布链路验证") + card("222", "自动化发布链路验证（二）");
    expect(await zhihuArticleListPage.inspect(document, command, noIdentity)).toEqual({
      pending: "no-match", detail: "列表里有 2 条作品都包含标题「自动化发布链路验证」，无法确定是哪一条",
    });
  });

  it("长标题截断，证据不能把结论挤掉", async () => {
    document.body.innerHTML = card("111", "完全无关的标题".repeat(6));
    const detail = (await zhihuArticleListPage.inspect(document, command, noIdentity) as { detail: string }).detail;
    expect(detail).toContain("…");
    expect(detail.length).toBeLessThan(120);
  });

  /**
   * 编辑器页与刚发布的作品页**都不做核对**,理由都不是身份 —— 它们只是还没到列表页。
   * 报「身份尚未就绪」会把人支去查一个不存在的问题(2026-09-23 实机)。
   */
  it("编辑器页与作品页说的是「还没到列表页」，不是「身份没好」", async () => {
    expect(await zhihuEditorPage.inspect(document, command, noIdentity)).toMatchObject({ pending: "elsewhere" });
    expect(await zhihuArticlePage.inspect(document, command, noIdentity)).toMatchObject({ pending: "elsewhere" });
  });
});
