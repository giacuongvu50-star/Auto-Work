import { xhsId } from "../../../../packages/core/src/collection/accounts/collection";
import type { PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import type { PublishInspectOutcome } from "./publish-page";
import { normalizeEditorText, readEditorText, writeEditorText } from './richtext';
import { findPublishButton, PublishButtonNotReady } from './publish-button';
import { waitForDom } from './domWait';

/**
 * selector 候选列表 —— 评审 §dogfooding 期风险:6 个高风险 selector
 * 都有 fallback 候选。优先级:data-testid > 已知 class > placeholder/accept 文本。
 * XHS 改版时优先看 data-testid 是否仍存在,不存在时降级到下一个。
 */
const SELECTORS = {
  accountLinks: [
    '[data-testid="account-info"] a[href*="/user/profile/"]',
    'header a[href*="/user/profile/"]',
    '.user-info a[href*="/user/profile/"]',
    '.account-info a[href*="/user/profile/"]',
  ],
  titleInputs: [
    'input[data-testid="title-input"]',
    'input[name="title"]',
    'input[placeholder*="标题"]',
    'input[type="text"][placeholder*="标题"]',
  ],
  editors: [
    '[data-testid="editor"][contenteditable="true"]',
    '[contenteditable="true"][role="textbox"]',
    '.tiptap[contenteditable="true"]',
    '.ProseMirror[contenteditable="true"]',
    '.ql-editor[contenteditable="true"]',
  ],
  fileInputs: [
    'input[type="file"][data-testid*="upload"]',
    'input[type="file"][accept*="image"]',
    'input[type="file"]',
  ],
  uploadSuccess: [
    '[data-status="success"]',
    '[data-testid*="uploaded"]',
    '.upload-success',
    '.img-item[data-status="success"]',
  ],
  noteCards: [
    '.note-card',
    '[data-note-id]',
    '[data-testid*="note-card"]',
    '.note-item',
  ],
  /** 状态文字 fallback:data-status 属性 + 文字匹配双轨 */
  reviewStatuses: [
    { phase: "reviewing" as const, selectors: ['[data-status="reviewing"]', '[data-status="auditing"]'], texts: ["审核中"] },
    { phase: "published" as const, selectors: ['[data-status="published"]', '[data-status="success"]'], texts: ["已发布", "发布成功"] },
    { phase: "needs_action" as const, selectors: ['[data-status="failed"]', '[data-status="rejected"]', '[data-status="banned"]'], texts: ["审核不通过", "发布失败", "违规", "未通过"] },
  ],
};

export class PublishPageLoading extends Error {}
class ImagesNotReady extends Error {}
export function visible(e: Element) {
  if (e.closest('[hidden], [aria-hidden="true"]')) return false;
  for (let node: Element | null = e; node; node = node.parentElement) {
    const style = e.ownerDocument!.defaultView!.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

/** 找不到时报错,列出实际找到的候选,便于 dogfooding 期反馈 */
function queryUnique<T extends Element>(doc: Document, key: keyof typeof SELECTORS): T {
  const selectors = SELECTORS[key] as string[];
  for (const sel of selectors) {
    const els = [...doc.querySelectorAll<T>(sel)].filter(visible);
    if (els.length === 1) return els[0];
  }
  // 找不到时 dump 实际匹配数,便于定位 selector 失效
  const dump = selectors.map((sel) => `${sel}: ${doc.querySelectorAll(sel).length}`).join(" | ");
  throw new Error(`页面控件无法唯一定位(${String(key)}): ${dump}`);
}

export function verifyPublishAccount(doc: Document, expected: string, currentIdentity?: () => string | null) {
  const text = doc.body.textContent ?? "";
  if (/扫码登录|请先登录|安全验证|拖动滑块|验证码/.test(text)) throw new Error("请在浏览器完成登录或验证，再核对任务");
  const observedId = currentIdentity?.();
  if (observedId && observedId !== expected) throw new Error("当前创作者账号与 Gravity 所选账号不一致，已停止发布");
  const ids = [...new Set([...doc.querySelectorAll<HTMLAnchorElement>(SELECTORS.accountLinks.join(","))].filter(visible).map(a => xhsId(a.href, "account")).filter(Boolean))];
  if (ids.length > 1 || ids.length === 1 && ids[0] !== expected) throw new Error("创作者账号证据冲突或与 Gravity 所选账号不一致，已停止发布");
  if (!observedId && ids.length !== 1) throw new PublishPageLoading("尚未读取到创作者当前账号 ID；请重新加载新版插件，并关闭此页后从 Gravity 重新发起发布");

}

export async function waitPublishCondition(test: () => boolean, timeout = 30_000, hint?: () => string) {
  // **事件驱动**,不是轮询:后台标签里定时器被节流,250ms 轮询会**假超时**(见 `domWait`)
  try {
    await waitForDom(() => test(), { timeoutMs: timeout, what: "publish-condition-pending" });
  } catch (error) {
    // `test` 自己抛的错原样抛出去(那是页面/选择器的问题),只把「等不到」翻成带现场的那句
    if (!(error instanceof Error) || error.message !== "publish-condition-pending") throw error;
    throw new Error(`页面操作超时，已停止（${hint?.() ?? "请检查浏览器页面"}），未自动重复提交`);
  }
}

/** 文件 input 常被样式隐藏；检查其面板可见性，并只接受图片类型。 */
export function imageFileInput(doc: Document): HTMLInputElement | null {
  const inputs = [...doc.querySelectorAll<HTMLInputElement>('input[type="file"]')].filter(input => {
    const types = input.accept.toLowerCase().split(",").map(type => type.trim()).filter(Boolean);
    return !input.disabled && !input.closest('[hidden], [aria-hidden="true"]') && visible(input.parentElement ?? input)
      && types.length > 0 && types.every(type => /^image\//.test(type) || /^\.(?:jpg|jpeg|png|webp|gif|bmp|heic|heif|avif)$/.test(type));
  });
  return inputs.length === 1 ? inputs[0] : null;
}

/** 对同名副本检查真实布局和命中目标，不把屏幕外菜单当成当前页签。 */
export function reachableUploadTab(element: HTMLElement) {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  if (!win || typeof doc.elementFromPoint !== "function" || element.closest('[inert], [disabled], [aria-disabled="true"]')) return false;
  for (let node: Element | null = element; node; node = node.parentElement) {
    const style = win.getComputedStyle(node);
    if (style.opacity === "0" || style.visibility === "collapse") return false;
  }
  return [...element.getClientRects()].some(rect => {
    const left = Math.max(0, rect.left), right = Math.min(win.innerWidth, rect.right);
    const top = Math.max(0, rect.top), bottom = Math.min(win.innerHeight, rect.bottom);
    if (right <= left || bottom <= top) return false;
    const hit = doc.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    if (hit === element || hit && element.contains(hit)) return true;
    // Saved creator-page HTML shows an aria-hidden click proxy layered over the
    // real tab. The real tab still owns the handler, but elementFromPoint hits
    // its transparent sibling instead. Accept only the matching sibling proxy.
    const tab = element.closest<HTMLElement>('.creator-tab[data-hp-bound]');
    const proxy = hit?.closest<HTMLElement>('[button-hp-installed][data-hp-kind]');
    return !!tab && !!proxy && proxy.parentElement === tab.parentElement
      && proxy.getAttribute('data-hp-kind') === `creator-tab-${element.textContent?.replace(/\s+/g, '')}`;
  });
}

const IMAGE_UPLOAD_LABELS = new Set(["上传图文", "上传图片", "发布图文", "图文笔记", "图文"]);
const VIDEO_UPLOAD_LABELS = new Set(["上传视频", "发布视频", "视频笔记", "视频"]);

/** 页签可能是普通 div；匹配明确的图文入口并消除同一入口的父子重复。 */
function imageUploadTabs(doc: Document): HTMLElement[] {
  const candidates = [...doc.body.querySelectorAll<HTMLElement>("*")].filter(element =>
    typeof element.click === "function" && !element.matches('script, style, template, [disabled], [aria-disabled="true"]')
    && IMAGE_UPLOAD_LABELS.has(element.textContent?.replace(/\s+/g, "") ?? "") && visible(element));
  const leaves = candidates.filter(element => !candidates.some(child => child !== element && element.contains(child)));
  const likelyTabs = leaves.filter(element => {
    const label = element.textContent?.replace(/\s+/g, "");
    if (label === "上传图文" || label === "上传图片" || label === "发布图文") return true;
    if (element.closest('[role="tab"], button, [class*="tab"]')) return true;
    const siblings = element.parentElement?.children ?? [];
    return [...siblings].some(sibling => sibling !== element && VIDEO_UPLOAD_LABELS.has(sibling.textContent?.replace(/\s+/g, "") ?? ""));
  });
  return likelyTabs.length > 1 ? likelyTabs.filter(reachableUploadTab) : likelyTabs;
}

/** 创作者外壳有时把发布编辑器放在同源 iframe 中；只在唯一可读的编辑页内寻找上传控件。 */
function editorDocument(doc: Document): Document {
  if (imageFileInput(doc) || imageUploadTabs(doc).length) return doc;
  const frames = [...doc.querySelectorAll<HTMLIFrameElement>('iframe')];
  const readable = frames.map(frame => {
    try { return frame.contentDocument; } catch { return null; }
  }).filter((frame): frame is Document => !!frame?.body);
  const editors = readable.filter(frame => imageFileInput(frame) || imageUploadTabs(frame).length);
  if (editors.length === 1) return editors[0];
  if (editors.length === 0 && readable.length === 1 && frames.length === 1) return readable[0];
  return doc;
}

/** 图片上传可能切换编辑视图；填写阶段重新找同时具有标题与正文的唯一页面。 */
function formDocument(doc: Document): Document {
  const frames = [...doc.querySelectorAll<HTMLIFrameElement>('iframe')].flatMap(frame => {
    try { return frame.contentDocument?.body ? [frame.contentDocument] : []; } catch { return []; }
  });
  const forms = [doc, ...frames].filter(candidate =>
    candidate.querySelector(SELECTORS.titleInputs.join(',')) && candidate.querySelector(SELECTORS.editors.join(',')));
  return forms.length === 1 ? forms[0] : editorDocument(doc);
}

function formHint(doc: Document) {
  const target = formDocument(doc);
  const inputs = [...target.querySelectorAll<HTMLInputElement>('input')].slice(0, 8)
    .map(input => `${input.type}:${input.placeholder || input.getAttribute('aria-label') || '无标签'}`);
  return `当前编辑页输入框 ${inputs.join('/') || '无'}；正文编辑区 ${target.querySelectorAll('[contenteditable="true"]').length} 个；${uploadEntryHint(doc)}`;
}

function uploadEntryHint(doc: Document) {
  const labels = [...doc.querySelectorAll<HTMLElement>('button, [role="tab"], [class*="tab"]')]
    .filter(visible).map(element => element.textContent?.replace(/\s+/g, "") ?? "")
    .filter(label => label.length > 0 && label.length <= 12 && /图文|图片|视频|笔记|上传/.test(label));
  const frames = [...doc.querySelectorAll<HTMLIFrameElement>('iframe')].slice(0, 3).map(frame => {
    const source = frame.getAttribute('src');
    let location = "未标记地址";
    try { if (source) { const url = new URL(source, doc.baseURI); location = url.origin + url.pathname; } } catch {}
    let readable = false;
    try { readable = !!frame.contentDocument?.body; } catch {}
    return `${location}（${readable ? "可读取" : "不可读取"}）`;
  });
  return `可见入口文字 ${[...new Set(labels)].slice(0, 8).join("/") || "无"}；内嵌页面 ${frames.length} 个：${frames.join("/") || "无"}`;
}

export async function preparePublish(doc: Document, command: PublishCommand, currentIdentity?: () => string | null) {
  let lastMessage = "等待创作者页面加载";
  try {
    await waitPublishCondition(() => {
      try { verifyPublishAccount(doc, command.expectedAccountId, currentIdentity); return true; }
      catch (error) { if (!(error instanceof PublishPageLoading)) throw error; lastMessage = error.message; return false; }
    }, 30_000, () => lastMessage);
  } catch (error) { if (error instanceof Error && error.message.startsWith("页面操作超时")) throw new Error(lastMessage); throw error; }

  // 找图文上传入口(带超时降级提示)
  let selected = false;
  let tabCount = 0;
  try {
    await waitPublishCondition(() => {
      try { verifyPublishAccount(doc, command.expectedAccountId, currentIdentity); }
      catch (e) { if (e instanceof PublishPageLoading) return false; throw e; }
      const editor = editorDocument(doc);
      if (imageFileInput(editor)) return true;
      if (!selected) {
        const tabs = imageUploadTabs(editor);
        tabCount = tabs.length;
        if (tabs.length === 1) { tabs[0].click(); selected = true; }
      }
      return false;
    }, 15_000, () => {
      const reason = selected ? "已点击上传图文，但未找到唯一可用的图片上传控件" : tabCount > 1 ? `发现 ${tabCount} 处上传图文入口，无法确定目标` : "未找到可点击的上传图文入口";
      const editor = editorDocument(doc);
      return `${reason}；文件控件 ${editor.querySelectorAll('input[type="file"]').length} 个；${uploadEntryHint(doc)}。请反馈此提示及当前选中的页签`;
    });
  } catch (error) {
    if (error instanceof Error) throw new Error(`图文上传入口未就绪: ${error.message}`);
    throw error;
  }
}

/** 优先使用图片编辑区，避免把右侧笔记预览或嵌套 success 标记重复计数。 */
export function uploadedImageState(doc: Document) {
  const areas = [...doc.querySelectorAll('.img-preview-area')].filter(visible);
  const roots: Element[] = areas.length ? areas : [doc.body];
  const hasState = (selector: string) => roots.some(root =>
    root.matches(selector) && visible(root) || [...root.querySelectorAll(selector)].some(visible));
  const busy = hasState('[aria-busy="true"], [data-status="uploading"], [data-status="pending"], .uploading');
  const failed = hasState('[data-status="error"], [data-status="failed"], .upload-error');
  const matches = areas.length === 1 ? [...areas[0].querySelectorAll('.pr')].filter(visible)
    : areas.length > 1 ? [] : [...doc.querySelectorAll(SELECTORS.uploadSuccess.join(','))].filter(visible);
  const cards = matches.filter(card => !matches.some(parent => parent !== card && parent.contains(card)));
  return { count: cards.length, busy, failed, ambiguous: areas.length > 1 };
}

function imagesReady(doc: Document, expected: number) {
  const state = uploadedImageState(doc);
  return state.count === expected && expected > 0 && !state.busy && !state.failed && !state.ambiguous;
}

export async function fillPublish(doc: Document, command: PublishCommand, files: File[],
  currentIdentity?: () => string | null, mode: 'publish' | 'draft' = 'publish') {
  verifyPublishAccount(doc, command.expectedAccountId, currentIdentity);
  if (files.length !== command.images.length || files.length < 1) throw new Error("素材传输未完成");
  await waitPublishCondition(() => !!imageFileInput(editorDocument(doc)), 15_000, () => "图片上传入口未出现");
  const target = editorDocument(doc);
  const fileInput = imageFileInput(target);
  if (!fileInput) throw new Error("没有唯一可用的图片上传入口，已停止上传");
  const transfer = new DataTransfer(); files.forEach(file => transfer.items.add(file));
  fileInput.files = transfer.files;
  fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  await waitPublishCondition(
    () => {
      verifyPublishAccount(doc, command.expectedAccountId, currentIdentity);
      return imagesReady(target, files.length);
    },
    90_000,
    () => {
      const state = uploadedImageState(target);
      return `图片上传未确认：识别 ${state.count}/${files.length} 张，上传中=${state.busy ? '是' : '否'}，失败=${state.failed ? '是' : '否'}，编辑区歧义=${state.ambiguous ? '是' : '否'}`;
    },
  );
  await waitPublishCondition(() => {
    const form = formDocument(doc);
    return !!form.querySelector(SELECTORS.titleInputs.join(',')) && !!form.querySelector(SELECTORS.editors.join(','));
  }, 15_000, () => `上传后标题或正文未出现：${formHint(doc)}`);
  const form = formDocument(doc);
  const title = queryUnique<HTMLInputElement>(form, "titleInputs");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, command.title);
  title.dispatchEvent(new Event("input", { bubbles: true }));
  title.dispatchEvent(new Event("change", { bubbles: true }));
  const editor = queryUnique<HTMLElement>(form, "editors");
  writeEditorText(editor, command.body);
  await new Promise(resolve => setTimeout(resolve, 500));
  let buttonMessage = mode === 'draft' ? '等待图文回读' : '等待发布按钮就绪';
  await waitPublishCondition(() => {
    try {
      if (mode === 'draft') checkDraft(doc, command, currentIdentity);
      else checkPublish(doc, command, currentIdentity);
      return true;
    }
    catch (error) {
      if (!(error instanceof PublishButtonNotReady || error instanceof ImagesNotReady)) throw error;
      buttonMessage = error.message; return false;
    }
  }, 30_000, () => buttonMessage);
}

export function checkDraft(doc: Document, command: PublishCommand, currentIdentity?: () => string | null) {
  verifyPublishAccount(doc, command.expectedAccountId, currentIdentity);
  const target = formDocument(doc);
  if (queryUnique<HTMLInputElement>(target, "titleInputs").value !== command.title) throw new Error("标题未正确保存，请检查页面标题或字数限制");
  const actual = readEditorText(queryUnique<HTMLElement>(target, "editors"));
  const expected = normalizeEditorText(command.body);
  if (actual !== expected) throw new Error(`正文编辑器内容未正确保存（预期 ${expected.length} 字符，读取 ${actual.length} 字符），请检查段落或平台字数限制`);
  if (!imagesReady(target, command.images.length) && !imagesReady(editorDocument(doc), command.images.length)) {
    const state = uploadedImageState(target);
    throw new ImagesNotReady(`图片尚未全部上传成功：识别 ${state.count}/${command.images.length} 张，上传中=${state.busy ? '是' : '否'}，失败=${state.failed ? '是' : '否'}，编辑区歧义=${state.ambiguous ? '是' : '否'}`);
  }
  return target;
}

export function checkPublish(doc: Document, command: PublishCommand, currentIdentity?: () => string | null) {
  return findPublishButton(checkDraft(doc, command, currentIdentity));
}

/** 只认关联作品卡片的明确状态；列表全局的“已发布”页签不是回执。 */
export function inspectPublishWhenReady(doc: Document, command: PublishCommand, currentIdentity?: () => string | null): PublishInspectOutcome {
  try { return inspectPublish(doc, command, currentIdentity); }
  catch (error) {
    // 这一处是真·身份待就绪 —— 值是 `identity` 名副其实。
    // 但把 `PublishPageLoading` 那句话一起带出去:它比编排层的通用文案具体得多
    // (「请重新加载新版插件」这类下一步),原先被这个 catch 丢掉了。
    if (error instanceof PublishPageLoading) return { pending: 'identity' as const, detail: error.message };
    throw error;
  }
}

function visibleLeaves(root: Element, matches: (text: string) => boolean = () => true): Element[] {
  return [...root.querySelectorAll('*')].filter(element => !element.children.length
    && !element.matches('script, style, template') && matches(element.textContent?.trim() ?? '') && visible(element));
}

function visibleDates(root: Element): number[] {
  return visibleLeaves(root, text => /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?$/.test(text)).flatMap(element => {
    const raw = element.textContent?.trim() ?? '';
    if (!/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?$/.test(raw)) return [];
    // 创作者中文列表显示北京时间，不能随运行电脑的时区改变。
    const iso = raw.replace(/\s+/, 'T') + (raw.length === 16 ? ':00' : '');
    const time = Date.parse(`${iso}+08:00`);
    if (!Number.isFinite(time) || new Date(time + 8 * 3600000).toISOString().slice(0, 19) !== iso) return [];
    return [time];
  });
}

/** 未知 class 时取标题附近最小的图片/日期容器，不上升到整页查找状态。 */
function semanticCards(doc: Document, title: string): Element[] {
  const titles = visibleLeaves(doc.body, text => text === title);
  const cards = new Set<Element>();
  for (const titleElement of titles) {
    let ancestor = titleElement.parentElement;
    for (let depth = 0; ancestor && ancestor !== doc.body && depth < 5; depth++, ancestor = ancestor.parentElement) {
      if (ancestor.matches('main, nav, header') || ancestor.querySelector('nav, header, [role="tablist"]')) break;
      const dates = visibleDates(ancestor);
      if (dates.length > 1 || titles.filter(element => ancestor!.contains(element)).length > 1) break;
      if (dates.length === 1 && [...ancestor.querySelectorAll('img')].some(visible)) {
        cards.add(ancestor); break;
      }
    }
  }
  return [...cards];
}

function cardIds(card: Element): string[] {
  let impressionId: unknown;
  try { impressionId = JSON.parse(card.getAttribute('data-impression') ?? '{}')?.noteTarget?.value?.noteId; } catch {}
  return [...new Set([card.getAttribute('data-note-id'), impressionId,
    ...[...card.querySelectorAll<HTMLAnchorElement>('a[href]')].map(a => xhsId(a.href, 'note'))]
    .filter((id): id is string => typeof id === 'string' && /^[0-9a-f]{24}$/i.test(id)))];
}

function matchedCard(doc: Document, command: PublishCommand): Element | null {
  if (!command.submittedAt) return null;
  const knownId = command.noteUrl ? xhsId(command.noteUrl, "note") : null;
  const explicit = [...doc.querySelectorAll(SELECTORS.noteCards.join(','))].filter(visible);
  const candidates = [...new Set([...explicit, ...(!knownId ? semanticCards(doc, command.title) : [])])];
  const matched = candidates.filter(card => {
    if (knownId) return cardIds(card).includes(knownId);
    const title = card.querySelector('[data-testid="note-title"], .note-title, .title')?.textContent?.trim();
    if (title !== command.title && !visibleLeaves(card, text => text === command.title).length) return false;
    const rawTime = card.querySelector('time')?.getAttribute('datetime') ?? card.getAttribute('data-publish-time');
    const dates = rawTime ? [/^\d+$/.test(rawTime) ? Number(rawTime) * (rawTime.length === 10 ? 1000 : 1) : Date.parse(rawTime)] : visibleDates(card);
    return dates.length === 1 && Number.isFinite(dates[0]) && dates[0] >= command.submittedAt! - 60_000 && dates[0] <= command.submittedAt! + 10 * 60_000;
  });
  // 同一张卡片的嵌套标记只算一次；不同卡片仍必须唯一。
  const cards = matched.filter(card => !matched.some(parent => parent !== card && parent.contains(card)));
  if (cards.length !== 1) return null;
  return cards[0];
}

export function inspectPublish(doc: Document, command: PublishCommand, currentIdentity?: () => string | null) {
  verifyPublishAccount(doc, command.expectedAccountId, currentIdentity);
  const card = matchedCard(doc, command);
  if (!card) return null;
  const ids = cardIds(card);
  if (ids.length > 1) return null;
  const id = ids[0];
  const noteUrl = id ? `https://www.xiaohongshu.com/explore/${id}` : undefined;
  const leaves = visibleLeaves(card, text => SELECTORS.reviewStatuses.some(status => status.texts.includes(text)));
  const statuses = SELECTORS.reviewStatuses.filter(status =>
    status.selectors.some(selector => [...card.querySelectorAll(selector)].some(visible))
    || leaves.some(element => status.texts.includes(element.textContent?.trim() ?? '')));
  if (statuses.length !== 1) return null;
  const status = statuses[0];
  // 审核中的列表可能没有详情链接；服务端允许先记录审核状态。
  if (!noteUrl && status.phase !== 'reviewing') return null;
  return { phase: status.phase, ...(noteUrl ? { noteUrl } : {}), message: status.texts[0] };
}

const filteredChecks = new WeakMap<Document, Set<string>>();
/** 核对列表归属，绝不以“全部”列表中没有审核标签推断成功。 */
export async function inspectCreatorReceipt(doc: Document, command: PublishCommand, currentIdentity?: () => string | null) {
  const direct = inspectPublishWhenReady(doc, command, currentIdentity);
  if (direct) return direct;
  const card = matchedCard(doc, command);
  if (!card || !card.matches('.note-card') || cardIds(card).length !== 1) return null;
  const ids = cardIds(card);
  const tabs = [...doc.querySelectorAll<HTMLElement>('.tab-bar .tab-item')].filter(visible);
  const published = tabs.filter(tab => tab.textContent?.trim() === '已发布');
  if (published.length !== 1 || published[0].classList.contains('tab-item--active')) return null;
  let checked = filteredChecks.get(doc);
  if (!checked) { checked = new Set(); filteredChecks.set(doc, checked); }
  if (checked.has(command.executionId)) return null;
  checked.add(command.executionId);
  const originalImpression = card.getAttribute('data-impression');
  const known = { ...command, noteUrl: `https://www.xiaohongshu.com/explore/${ids[0]}` };
  published[0].click();
  let found: ReturnType<typeof inspectPublish> = null;
  try {
    await waitPublishCondition(() => {
      verifyPublishAccount(doc, command.expectedAccountId, currentIdentity);
      if (!published[0].isConnected || !published[0].classList.contains('tab-item--active')) return false;
      const next = matchedCard(doc, known);
      if (!next || cardIds(next).length !== 1) return false;
      // 点击页签时旧卡片可能仍在；必须等列表更新完成。
      if (card.isConnected && next === card && next.getAttribute('data-impression') === originalImpression) return false;
      const explicit = inspectPublish(doc, known, currentIdentity);
      if (explicit) { found = explicit; return true; }
      const contrary = visibleLeaves(next, text => /审核|未通过|失败|违规/.test(text));
      if (contrary.length || next.querySelector('[data-status]')) return false;
      found = { phase: 'published', noteUrl: known.noteUrl, message: '已在已发布列表核对同一作品' };
      return true;
    }, 12_000, () => '已发布列表尚未确认同一作品，保留待核对');
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('页面操作超时')) throw error;
  }
  return found;
}
