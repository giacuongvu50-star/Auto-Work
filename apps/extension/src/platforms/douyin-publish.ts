import type { PublishPageAdapter } from "./publish-page";
import { douyinId } from "../../../../packages/core/src/collection/accounts/collection";
import { assertNoPublishInterruption } from './publish-interruption';

/**
 * 抖音创作页适配器(插件直发,`docs/39` P1-t)。
 *
 * ## ⚠️⚠️ 这个文件里的几乎每一条平台细节都**没有实测过**
 *
 * 写它的时候手上没有可用的创作者账号,所以下面 `DOUYIN` 常量块里的**路径与选择器
 * 全是按同类平台的经验推测的**,不是观测结果。按 `docs/38` §8 的约定,这些在实测回来
 * 之前**不得当作「已经通了」**。
 *
 * 实测后要改的只有 `DOUYIN` 那一块 + `prepare` 里的身份来源,其余结构不用动。
 *
 * ## 为什么「没实测也敢写」—— 这一层是**失败安全**的
 *
 * 三条性质合起来,让选择器猜错的后果有界:
 *
 * 1. **适配器不点击**(见 `publish-page.ts` 的分寸说明)——`check` 只**返回**要点的按钮,
 *    真正点下去的是调用方,而且只在服务端许可之后点一次。所以选择器猜错**不可能造成误发布**;
 * 2. `prepare` 找不到元素就**报错退出**,不会对着一个空页面乱填;
 * 3. `check` 会**逐字核对填进去的内容**(标题、正文长度)—— 填错了位置会被它抓出来。
 *
 * 最坏情况是「填错内容 → check 报错 → 用户看到提示后手动发布」,不是「悄悄发错东西」。
 *
 * ## 但有一条**不能猜**
 *
 * `prepare` 里要核对「当前登录的抖音账号 == Gravity 里选的那个」。身份来源不知道就是不知道 ——
 * **猜错会让「发到别人账号上」这件事看起来通过了检查**,那是这个文件里唯一会造成实际伤害的失误。
 * 所以那一条做成了硬闸门:读不到身份就停下来(见 `prepare`)。
 */

/**
 * ⚠️ 发布表单的选择器仍未实测；作品管理页地址与列表可见字段已在登录后观察。
 *
 * 唯一确定的是 origin —— 它来自 `packages/core/src/types.ts` 的 `CHANNEL_PUBLISH_URLS`
 * (`douyin: "https://creator.douyin.com/creator-micro/home"`),那是产品里已有的入口。
 */
const DOUYIN = {
  ORIGIN: "https://creator.douyin.com",
  /** 发布页地址已实测；表单选择器尚未验证。 */
  PUBLISH_PATH: "/creator-micro/content/upload",
  /** 视频选中后跳转到此表单；同一轮发布的核对与提交仍在这里执行。 */
  VIDEO_FORM_PATH: "/creator-micro/content/publish",
  /** 当前实机上传完成后的表单路由（2026-09-30）；与上一路由共用表单。 */
  VIDEO_POST_PATH: "/creator-micro/content/post/video",
  /** 多图上传后跳转到此表单；2026-09-30 六张图片实测。 */
  IMAGE_POST_PATH: "/creator-micro/content/publish-media/image-text",
  /** 同一图文表单的上传完成态路由；重试时实测。 */
  IMAGE_FORM_PATH: "/creator-micro/content/post/image",
  /** 作品管理页 —— 2026-09-29 登录后实测地址与「内容管理」作品列表 */
  MANAGE_PATH_PREFIX: "/creator-micro/content/manage",
} as const;

/** 登录态丢失 / 需要验证时页面上会出现这些词 —— 与知乎那份同款,先拦下来别继续填 */
const BLOCKED = /扫码登录|请先登录|安全验证|拖动滑块|验证码|登录后/;

/** 标题框:抖音这边标题是独立输入框,按 placeholder 找。**未实测** */
function titleInput(doc: Document): HTMLTextAreaElement | HTMLInputElement | null {
  return (
    doc.querySelector<HTMLTextAreaElement>('textarea[placeholder*="标题"]') ??
    doc.querySelector<HTMLInputElement>('input[placeholder*="标题"]')
  );
}

/** 正文编辑器:富文本一般是 contenteditable。**未实测** */
function editorOf(doc: Document): HTMLElement | null {
  return doc.querySelector<HTMLElement>('[contenteditable="true"]');
}

/** 图片上传入口。**未实测** */
function imageFileInput(doc: Document): HTMLInputElement | null {
  return doc.querySelector<HTMLInputElement>('input[type="file"][accept*="image"]');
}

/** 视频上传入口。**未实测** —— 抖音图文与视频是两个 tab,这个选择器未必在同一次会话里能找到 */
function videoFileInput(doc: Document): HTMLInputElement | null {
  return doc.querySelector<HTMLInputElement>('input[type="file"][accept*="video"]');
}

/** 上传页的页签由客户端渲染；内容脚本已就绪时，页签仍可能尚未挂到 DOM。 */
async function selectUploadTab(doc: Document, kind: "image" | "video"): Promise<void> {
  const label = kind === "video" ? "发布视频" : "发布图文";
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    assertNoPublishInterruption(doc, 'douyin');
    const tabs = [...doc.querySelectorAll<HTMLElement>('[class*="tab-item"]')]
      .filter((element) => element.textContent?.trim() === label);
    if (tabs.length > 1) throw new Error(`找到多个「${label}」页签，已停止发布`);
    if (tabs.length === 1) { tabs[0]!.click(); return; }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`等候 20 秒仍没找到「${label}」页签，已停止发布`);
}

async function waitForUploadInput(doc: Document, kind: "image" | "video"): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    assertNoPublishInterruption(doc, 'douyin');
    if (kind === "video" ? videoFileInput(doc) : imageFileInput(doc)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`页签已打开，但没找到抖音的${kind === "video" ? "视频" : "图片"}上传入口，已停止发布`);
}

async function waitForEditor(doc: Document, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    assertNoPublishInterruption(doc, 'douyin');
    if (titleInput(doc) && editorOf(doc)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("上传素材后仍未出现抖音标题框或配文编辑器，已停止发布");
}

/** 发布按钮在视频只上传一小部分时就已启用；必须看到上传完成后的预览再提交。 */
async function waitForVideoTransferDone(doc: Document, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    assertNoPublishInterruption(doc, 'douyin');
    const text = doc.body.textContent ?? "";
    if (text.includes("重新上传") && !text.includes("上传过程中请不要删除/移动文件")) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("视频上传后仍未出现完成预览，已停止提交；请在抖音页面核对上传状态");
}

/**
 * 视频上传 + 转码的等待上限。
 *
 * ⚠️ **这个值是拍的**:抖音的实际耗时(多久传完、多久转完)完全没实测过,
 * 见 `docs/39` §10 第 6 条。取宽是因为「等不到」的代价是明确报错并请用户手动发布,
 * 而「等太短」会让本来会成功的发布被判失败。
 */
const VIDEO_UPLOAD_TIMEOUT_MS = 10 * 60_000;

/**
 * 发布按钮:按可见文本找,且**要求唯一 + 可用**。
 *
 * 要求唯一:「两个候选就停下来,不赌哪个对」。
 *
 * 要求**可点**(2026-09-23 加):视频传完之前按钮是禁用的 —— 只看「找没找到」的话,
 * 会把一个点不动的按钮当成「可以发布了」返回回去,发布就静静地什么也没发生。
 * 这一条对图文与视频都用得上。
 */
function publishButton(doc: Document): HTMLElement | null {
  const candidates = Array.from(doc.querySelectorAll<HTMLElement>("button, [role=button]")).filter(
    (el) =>
      el.textContent?.trim() === "发布" &&
      el.offsetParent !== null &&
      !(el as HTMLButtonElement).disabled &&
      el.getAttribute("aria-disabled") !== "true",
  );
  return candidates.length === 1 ? candidates[0]! : null;
}

/** 等到「发布按钮可点」为止。**等的是我们真正需要的东西**,不是猜「转码完成」的信号 —— 见 fill 里的说明 */
async function waitForPublishableButton(doc: Document, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    assertNoPublishInterruption(doc, 'douyin');
    if (publishButton(doc)) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(
    `等了 ${Math.round(timeoutMs / 60000)} 分钟也没等到可点的「发布」按钮 —— ` +
      "视频可能还在上传/转码,也可能页面结构与预期不同(选择器未实测,见 docs/39 §10)。" +
      "已停止;请在浏览器里确认后手动发布这一条。",
  );
}

export const douyinPublishPage: PublishPageAdapter = {
  matches: (origin, pathname) => {
    const path = pathname.replace(/\/$/, "");
    return origin === DOUYIN.ORIGIN && (path === DOUYIN.PUBLISH_PATH || path === DOUYIN.VIDEO_FORM_PATH || path === DOUYIN.VIDEO_POST_PATH || path === DOUYIN.IMAGE_POST_PATH || path === DOUYIN.IMAGE_FORM_PATH);
  },

  /**
   * ⚠️ **未验证**。抖音提交后是跳转到作品管理页、还是留在原页弹成功提示,不知道。
   *
   * 按知乎那份同样的取舍:**不确定的一律返 false** —— 宁可报「未确认平台已接收」
   * 让用户去核对,也不能误报成功(误报成功会让用户以为发出去了)。
   */
  submissionDone: () => false,

  async prepare(doc, command, ctx) {
    if (BLOCKED.test(doc.body.textContent ?? "")) {
      throw new Error("请在浏览器完成登录或验证，再核对任务");
    }

    // ── 身份核对:**这条是硬闸门,不猜** ──
    //
    // 抖音创作页里哪个位置能读到「当前登录账号的 sec_uid」,没有实测过,所以这里
    // **不写任何猜测性的读取方式**。理由:身份读错会让「发到别人账号上」看起来通过了检查,
    // 而那个错误是静默的 —— 本仓库对这类事的约定是「拿不到就停下来,不猜」。
    const observed = ctx.creatorId();
    if (!observed) {
      throw new Error(
        "尚未读取到抖音创作者身份；请确认插件已重载且发布页的 check/user 请求成功，然后重试",
      );
    }
    if (observed !== command.expectedAccountId) {
      throw new Error("当前抖音账号与 Gravity 所选账号不一致，已停止发布");
    }

    const videoCount = command.images.filter((file) => file.kind === "video").length;
    if (videoCount > 1 || (videoCount && command.images.length !== 1) || !command.images.length)
      throw new Error("抖音发布素材类型或数量不合法，已停止发布");
    const kind = videoCount ? "video" : "image";
    await selectUploadTab(doc, kind);
    await waitForUploadInput(doc, kind);
    // 实际页面先显示上传区；标题与配文框要等素材上传后才出现。
  },

  async fill(doc, command, files, ctx) {
    assertNoPublishInterruption(doc, 'douyin');
    // 与 xhs/知乎 同款:填之前再核一次身份,防止等待期间用户切了账号
    if (ctx.creatorId() !== command.expectedAccountId) {
      throw new Error("当前抖音账号与 Gravity 所选账号不一致，已停止发布");
    }

    // ── 素材按 **MIME** 分流 ──
    //
    // 载荷层已经保证图文与视频互斥(`validatePublishPayload` 的分流),所以这里
    // 要么是一组图片、要么是一个视频。用文件的 MIME 判,而不是靠 index 去对描述符 ——
    // 描述符到这一层的映射只靠位置,位置错了就会静默发错东西。
    const video = files.find((f) => f.type.startsWith("video/"));
    const images = files.filter((f) => !f.type.startsWith("video/"));
    const videoDeadline = video ? Date.now() + VIDEO_UPLOAD_TIMEOUT_MS : 0;

    if (video && images.length) {
      // 上游没按互斥的规矩来 —— 停下来,别替它猜该发哪一种
      throw new Error("同时收到了视频和图片，无法判断该发哪一种，已停止");
    }

    if (video) {
      const remaining = () => Math.max(0, videoDeadline - Date.now());
      const input = videoFileInput(doc);
      if (!input) {
        throw new Error("没找到抖音的视频上传入口（选择器未实测/可能页面改版）；请手动发布这一条");
      }
      const transfer = new DataTransfer();
      transfer.items.add(video);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await waitForEditor(doc, remaining());
      await waitForVideoTransferDone(doc, remaining());
    } else if (images.length) {
      const fileInput = imageFileInput(doc);
      if (!fileInput) {
        throw new Error("没找到抖音的图片上传入口（选择器未实测/可能页面改版）；请手动发布这一条");
      }
      const transfer = new DataTransfer();
      images.forEach((file) => transfer.items.add(file));
      fileInput.files = transfer.files;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      await waitForEditor(doc, 2 * 60_000);
    }

    const title = titleInput(doc);
    if (!title) throw new Error("抖音标题框尚未就绪，已停止发布");
    // 用原型上的 setter 写 value:直接赋值受控组件不会触发它的 onChange,
    // 表现是「内容填进去了但平台自己不知道」(与知乎同一处踩坑)
    const proto = title instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(title, command.title);
    title.dispatchEvent(new Event("input", { bubbles: true }));
    title.dispatchEvent(new Event("change", { bubbles: true }));

    const editor = editorOf(doc);
    if (!editor) throw new Error("抖音正文编辑器尚未就绪，已停止发布");
    // 抖音的话题是正文里的 `#词`,postProtocol 已经把它拼进 body 了,这里不用单独处理 ——
    // ⚠️ 但「提交时才解析」这条没有实测过,见 docs/39 §10 第 4 条。
    editor.focus();
    doc.execCommand("insertText", false, command.body);
    editor.dispatchEvent(new Event("input", { bubbles: true }));

    await new Promise((resolve) => setTimeout(resolve, 600));
    // 标题与配文写入后才等按钮可点；图片上传和视频转码都可能比表单渲染慢。
    await waitForPublishableButton(doc, video ? Math.max(0, videoDeadline - Date.now()) : 2 * 60_000);
  },

  check(doc, command, ctx) {
    assertNoPublishInterruption(doc, 'douyin');
    if (ctx.creatorId() !== command.expectedAccountId) {
      throw new Error("当前抖音账号与 Gravity 所选账号不一致，已停止发布");
    }

    // **逐字核对** —— 这是「选择器猜错了」的兜底:填到别的框里、被平台截断、
    // 富文本没吃进去,都会在这里暴露,而不是等到用户点完发布才发现
    const title = titleInput(doc);
    if (!title || title.value !== command.title) {
      throw new Error("标题未正确写入，已停止（可能是选择器不对或超出平台字数限制）；请手动发布这一条");
    }
    const editor = editorOf(doc);
    // 视频表单的富文本编辑器在正文末尾自动插入 U+200B 占位符。
    const normalize = (value: string) => value.replace(/[\s\u200b-\u200d\ufeff]+/g, "");
    const actual = normalize(editor?.textContent ?? "");
    const expected = normalize(command.body);
    if (actual !== expected) {
      throw new Error(
        `正文未正确写入（预期 ${expected.length} 字符，读取 ${actual.length} 字符），请检查正文或平台字数限制；已停止`,
      );
    }

    const button = publishButton(doc);
    if (!button) throw new Error("没找到唯一可用的「发布」按钮，已停止（避免点错）；请手动发布这一条");
    return button;
  },

  /**
   * 发布页不做回执核对；作品管理页由 douyinManagePage 处理。
   *
   * **理由写 `elsewhere` 而不是 `identity`**:这是发布页,不是核对页 —— 与身份无关。
   * 写成 `identity` 会让编排层报「当前账号身份尚未就绪」,把人支去查一个不存在的问题。
   */
  async inspect() {
    return { pending: "elsewhere" as const, detail: "当前仍在抖音发布页，请到作品管理页核对" };
  },
};

function visible(element: Element): boolean {
  return element.getClientRects().length > 0;
}

function leaves(root: Element, predicate: (text: string) => boolean): Element[] {
  return [...root.querySelectorAll("*")].filter((element) =>
    !element.children.length && visible(element) && predicate(element.textContent?.trim() ?? ""));
}

/** 创作者中心列表实测使用「2024年11月17日 21:52」格式，按北京时间解读。 */
function listDates(root: Element): number[] {
  return leaves(root, (value) => /^\d{4}年\d{1,2}月\d{1,2}日\s+\d{2}:\d{2}$/.test(value))
    .flatMap((element) => {
      const match = element.textContent?.trim().match(/^(\d{4})年(\d{1,2})月(\d{1,2})日\s+(\d{2}):(\d{2})$/);
      if (!match) return [];
      const iso = `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}T${match[4]}:${match[5]}:00+08:00`;
      const time = Date.parse(iso);
      return Number.isFinite(time) ? [time] : [];
    });
}

/** 只用同一条作品的标题、发布时间、状态，避免把整页的「已发布」当成本任务回执。 */
function receiptCard(doc: Document, command: Parameters<PublishPageAdapter["inspect"]>[1]): Element | null {
  if (!command.submittedAt || !command.title.trim()) return null;
  const title = command.title.trim();
  const candidates = new Set<Element>();
  // 列表可能把标题和正文渲染在同一个叶子节点。要求后缀与本次正文一致，
  // 不能只用标题前缀，否则同名旧作品可能被误认。
  const compact = (value: string) => value.replace(/[\s\u200b-\u200d\ufeff]+/g, "");
  for (const leaf of leaves(doc.body, (value) => {
    const text = value.replace(/^\d{2}:\d{2}(?::\d{2})?\s+/, "");
    return text === title || compact(text) === compact(`${title}${command.body}`);
  })) {
    let ancestor = leaf.parentElement;
    for (let depth = 0; ancestor && ancestor !== doc.body && depth < 8; depth++, ancestor = ancestor.parentElement) {
      const dates = listDates(ancestor);
      if (dates.length > 1) break;
      if (dates.length !== 1) continue;
      const statuses = leaves(ancestor, (value) => value === "已发布" || value === "审核中" || value === "审核未通过");
      // 短信验证可能发生在提交许可之后；本轮图文从许可到平台发布时间相隔 11 分钟。
      // 仍要求标题+正文、单条状态和唯一候选，不单靠扩大时间窗认领作品。
      if (statuses.length === 1 && dates[0]! >= command.submittedAt - 60_000 && dates[0]! <= command.submittedAt + 30 * 60_000) {
        candidates.add(ancestor);
        break;
      }
    }
  }
  return candidates.size === 1 ? [...candidates][0]! : null;
}

/** 作品管理页只读核对。链接缺失时保持待确认，不用标题或全局状态冒充发布成功。 */
export const douyinManagePage: PublishPageAdapter = {
  matches: (origin, pathname) => origin === DOUYIN.ORIGIN && pathname.replace(/\/$/, "") === DOUYIN.MANAGE_PATH_PREFIX,
  submissionDone: (doc) => leaves(doc.body, (value) => value === "内容管理").length > 0,
  async prepare() { throw new Error("这是作品管理页，不能在这里发布"); },
  async fill() { throw new Error("这是作品管理页，不能在这里填写"); },
  check() { throw new Error("这是作品管理页，不能在这里发布"); },
  async inspect(doc, command, ctx) {
    const observed = ctx.creatorId();
    if (!observed) return { pending: "identity", detail: "作品管理页尚未读取到当前抖音账号身份" };
    if (observed !== command.expectedAccountId) throw new Error("当前抖音账号与 Gravity 所选账号不一致，已停止核对");
    const card = receiptCard(doc, command);
    if (!card) return { pending: "no-match", detail: "作品列表未找到标题、提交时间和状态都匹配的唯一作品" };
    if (leaves(card, (value) => value === "审核未通过").length === 1) return { phase: "needs_action", message: "抖音同一作品审核未通过，请到作品管理页查看原因；不会自动重新提交" };
    if (leaves(card, (value) => value === "审核中").length === 1) return { phase: "reviewing", message: "同一作品正在审核" };
    if (leaves(card, (value) => value === "已发布").length !== 1) return { pending: "no-match", detail: "同一作品尚无明确的已发布状态" };
    const urls = [...new Set([...card.querySelectorAll<HTMLAnchorElement>("a[href]")]
      .filter(visible)
      .map((anchor) => anchor.href)
      .filter((href) => douyinId(href, "video") !== null))];
    if (urls.length !== 1) return { pending: "no-match", detail: "同一作品显示已发布，但尚未找到唯一的公开作品链接" };
    return { phase: "published", noteUrl: urls[0], message: "已在抖音作品管理页核对同一作品" };
  },
};

/** 供测试与实测核对用 */
export const DOUYIN_PUBLISH = DOUYIN;
