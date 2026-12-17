import { validateBilibiliOptions, type PublishCommand } from "../../../../packages/core/src/publishing/schedule/extension-publish";
import type { PublishPageAdapter, PublishPageContext } from "./publish-page";
import { assertNoPublishInterruption } from "./publish-interruption";

const UPLOAD_PATH = "/platform/upload/video/frame";
export const BILIBILI_MANAGE_PATH = "/platform/upload-manager/article";
const TITLE = 'input[placeholder="请输入稿件标题"]';
const DESCRIPTION = '.ql-editor[data-placeholder="填写更全面的相关信息，让更多的人能找到你的视频吧"]';
const DECLARATION = 'input[placeholder="请选择符合您视频内容的创作声明"]';
const FILE_ITEMS = '.upload-queue .file-list .file-item';
const uploads = new WeakMap<Document, { executionId: string; name: string }>();

function unique<T extends Element>(doc: Document, selector: string): T | null {
  const found = [...doc.querySelectorAll<T>(selector)];
  if (found.length > 1) throw new Error(`B 站控件不唯一（${selector}），已停止投稿`);
  return found[0] ?? null;
}
function visible(el: Element): boolean { return el.getClientRects().length > 0; }
function exactVisible(doc: Document, selector: string, text: string): HTMLElement | null {
  const candidates = [...doc.querySelectorAll<HTMLElement>(selector)].filter(el => visible(el) && el.textContent?.trim() === text);
  if (candidates.length > 1) throw new Error(`B 站「${text}」控件不唯一，已停止投稿`);
  return candidates[0] ?? null;
}
async function waitFor(doc: Document, test: () => boolean, message: string, timeout = 20_000): Promise<void> {
  const deadline = Date.now() + timeout;
  for (;;) {
    assertNoPublishInterruption(doc, 'bilibili');
    if (test()) return;
    if (Date.now() >= deadline) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}
export async function currentBilibiliMid(): Promise<string | null> {
  try {
    const response = await chrome.runtime.sendMessage({ type: "BILIBILI_PUBLISH_IDENTITY" }) as { mid?: unknown; error?: unknown };
    if (response?.error) throw new Error(String(response.error));
    return typeof response?.mid === "string" && /^\d{1,20}$/.test(response.mid) ? response.mid : null;
  } catch { throw new Error("插件未能读取 B 站当前登录身份，已停止自动投稿"); }
}
function identity(command: PublishCommand, ctx: PublishPageContext): void {
  const observed = ctx.creatorId();
  if (!observed) throw new Error("B 站当前浏览器会话没有可确认的登录 mid，已停止自动投稿");
  if (observed !== command.expectedAccountId) throw new Error("B 站当前登录账号与 Gravity 所选账号不一致，已停止自动投稿");
}
function validateCommand(command: PublishCommand): void {
  const videos = command.images.filter(item => item.kind === "video" && /^(video\/mp4|video\/webm)$/.test(item.mime));
  if (videos.length !== 1 || command.images.length !== 1) throw new Error("B 站投稿需要一段 MP4 或 WebM 视频；使用视频帧封面，不接收独立封面");
  if (!/^\d{1,20}$/.test(command.expectedAccountId)) throw new Error("B 站目标账号 mid 不合法，已停止发布");
  validateBilibiliOptions(command.bilibili);
  if (!command.title.trim() || [...command.title].length > 80 || [...command.body].length > 2000) throw new Error("B 站标题最多 80 字，简介最多 2000 字");
  const tags = command.hashtags ?? [];
  if (tags.length > 10 || tags.some(tag => !tag.replace(/^#/, "").trim() || [...tag.replace(/^#/, "")].length > 20)) throw new Error("B 站标签最多 10 个，每个最多 20 字");
  if (new Set(tags.map(tag => tag.replace(/^#/, "").trim())).size !== tags.length) throw new Error("B 站标签不能重复");
}
function videoInput(doc: Document): HTMLInputElement | null {
  return unique(doc, '.bcc-upload-wrapper input[type="file"][accept*=".mp4"]');
}
function setInput(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}
function uploadComplete(doc: Document, command: PublishCommand): boolean {
  const run = uploads.get(doc);
  const items = [...doc.querySelectorAll(FILE_ITEMS)];
  if (!run || run.executionId !== command.executionId || items.length !== 1) return false;
  return items[0]!.querySelector('.title-text')?.getAttribute('title') === run.name &&
    items[0]!.querySelector('.file-item-content-status-text .success')?.textContent?.trim() === "上传完成" &&
    items[0]!.querySelector('.file-item-content-progress-inner.success') !== null;
}
function hasCover(doc: Document): boolean {
  const cover = unique<HTMLElement>(doc, '.cover-main .cover-img');
  // blob 预览尚未落地，不算封面上传完成。
  return !!cover && /https:\/\/(?:archive\.biliimg\.com|[^/]+\.hdslb\.com)\/bfs\//.test(cover.style.backgroundImage);
}
async function selectFields(doc: Document, command: PublishCommand): Promise<void> {
  const options = validateBilibiliOptions(command.bilibili);
  const declaration = unique<HTMLInputElement>(doc, DECLARATION);
  if (!declaration) throw new Error("未找到 B 站创作声明");
  if (declaration.value !== options.declaration) {
    declaration.click();
    await waitFor(doc, () => !!exactVisible(doc, '.bcc-select .bcc-option', options.declaration), "未找到所选创作声明");
    exactVisible(doc, '.bcc-select .bcc-option', options.declaration)!.click();
  }
  const category = unique<HTMLElement>(doc, '.video-human-type .select-controller');
  if (!category) throw new Error("未找到 B 站分区");
  if (category.querySelector('.select-item-cont')?.textContent?.trim() !== options.category) {
    category.click();
    await waitFor(doc, () => !!exactVisible(doc, '.video-human-type .drop-list-v2-item', options.category), "未找到所选 B 站分区");
    exactVisible(doc, '.video-human-type .drop-list-v2-item', options.category)!.click();
  }
  await waitFor(doc, () => declaration.value === options.declaration && category.querySelector('.select-item-cont')?.textContent?.trim() === options.category, "B 站分区或声明没有保存");
}
async function fillTags(doc: Document, command: PublishCommand): Promise<void> {
  // 平台会根据视频自动添加标签；不能保留与用户意图无关的推荐标签。
  // Vue 每删除一项都会重建标签节点，逐项重新查询，不能点击已经脱离文档的旧节点。
  for (let removed = 0; removed < 10; removed++) {
    const count = doc.querySelectorAll('.tag-container .label-item-v2-content').length;
    if (!count) break;
    const close = doc.querySelector('.tag-container .label-item-v2-container .close');
    if (!close) throw new Error("B 站自动标签未能移除");
    close.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitFor(doc, () => doc.querySelectorAll('.tag-container .label-item-v2-content').length < count, "B 站自动标签未能移除");
  }
  await waitFor(doc, () => doc.querySelectorAll('.tag-container .label-item-v2-content').length === 0, "B 站自动标签未能移除");
  const tagInput = () => {
    const input = unique<HTMLInputElement>(doc, '.tag-container input[placeholder="按回车键Enter创建标签"]');
    if (!input) throw new Error("未找到 B 站标签输入框");
    return input;
  };
  for (const tag of command.hashtags ?? []) {
    const text = tag.replace(/^#/, "").trim();
    const input = tagInput();
    setInput(input, text);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    await waitFor(doc, () => [...doc.querySelectorAll('.tag-container .label-item-v2-content')].some(el => el.textContent?.trim() === text), `B 站标签「${text}」未保存`);
  }
  setInput(tagInput(), "");
}
async function videoFrameCover(doc: Document): Promise<void> {
  if (hasCover(doc)) return;
  const slot = unique<HTMLElement>(doc, '.cover-main .cover-slot');
  if (!slot) throw new Error("未找到 B 站封面入口");
  slot.click();
  await waitFor(doc, () => !!exactVisible(doc, '.cover-editor-button .submit', "完成"), "未找到视频帧封面的完成按钮");
  exactVisible(doc, '.cover-editor-button .submit', "完成")!.click();
  await waitFor(doc, () => hasCover(doc), "B 站视频帧封面尚未生成，已停止投稿", 60_000);
}

export const bilibiliPublishPage: PublishPageAdapter = {
  matches: (origin, pathname) => origin === "https://member.bilibili.com" && pathname.replace(/\/$/, "") === UPLOAD_PATH,
  submissionDone: (doc) => !!doc.querySelector('img.complete-banner[alt="完成上传"]') && !!exactVisible(doc, 'button', '查看进度'),
  async prepare(doc, command) {
    assertNoPublishInterruption(doc, 'bilibili');
    validateCommand(command);
    const mid = await currentBilibiliMid();
    identity(command, { creatorId: () => mid });
    await waitFor(doc, () => !!videoInput(doc), "B 站投稿页未出现视频上传入口，已停止自动投稿");
    if (doc.querySelector(FILE_ITEMS)) throw new Error("B 站投稿页已有视频，请打开空白投稿页再重试，避免覆盖草稿");
  },
  async fill(doc, command, files, ctx) {
    assertNoPublishInterruption(doc, 'bilibili');
    identity(command, ctx);
    validateCommand(command);
    const video = files[0];
    if (files.length !== 1 || !video || video.name !== command.images[0]!.name || video.type !== command.images[0]!.mime || video.size !== command.images[0]!.size) throw new Error("B 站收到的视频与任务素材不一致");
    if (doc.querySelector(FILE_ITEMS)) throw new Error("B 站投稿页已有视频，请打开空白投稿页再重试，避免覆盖草稿");
    if (!videoInput(doc)) throw new Error("未找到 B 站视频上传入口");
    // BUploader 控件出现后，微应用仍在异步绑定任务管理器。等待入口稳定后
    // 使用 BccUpload（它还负责创建投稿任务，不能绕到独立 BUploader 控件）。
    const uploaderSelector = 'input[type="file"][name="buploader"][accept*=".mp4"]';
    await waitFor(doc, () => !!unique(doc, uploaderSelector), "B 站上传器尚未初始化，已停止上传", 60_000);
    const initialInput = videoInput(doc)!;
    await new Promise(resolve => setTimeout(resolve, 10_000));
    assertNoPublishInterruption(doc, 'bilibili');
    const input = videoInput(doc);
    if (!input || input !== initialInput) throw new Error("B 站上传入口在初始化期间变化，请重新尝试");
    const transfer = new DataTransfer(); transfer.items.add(video);
    const name = video.name.replace(/\.[^.]+$/, "");
    uploads.set(doc, { executionId: command.executionId, name });
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(doc, () => uploadComplete(doc, command) && !!unique(doc, TITLE) && !!unique(doc, DESCRIPTION), "B 站视频上传未完成，已停止提交，请到投稿页查看状态", 10 * 60_000);
    const title = unique<HTMLInputElement>(doc, TITLE)!;
    setInput(title, command.title);
    const editor = unique<HTMLElement>(doc, DESCRIPTION)!;
    editor.focus();
    const selection = doc.defaultView?.getSelection();
    const range = doc.createRange(); range.selectNodeContents(editor);
    selection?.removeAllRanges(); selection?.addRange(range);
    if (!doc.execCommand('insertText', false, command.body)) throw new Error("B 站简介编辑器拒绝写入");
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await selectFields(doc, command);
    await fillTags(doc, command);
    await videoFrameCover(doc);
  },
  check(doc, command, ctx) {
    assertNoPublishInterruption(doc, 'bilibili');
    identity(command, ctx);
    validateCommand(command);
    if (!uploadComplete(doc, command)) throw new Error("B 站本次视频未确认上传完成，已停止自动投稿");
    if (unique<HTMLInputElement>(doc, TITLE)?.value !== command.title) throw new Error("B 站标题未正确保存，已停止投稿");
    const normalize = (value: string) => value.replace(/\r\n/g, '\n').replace(/\n$/, '');
    const editor = unique<HTMLElement>(doc, DESCRIPTION);
    if (!editor || normalize(editor.innerText ?? editor.textContent ?? '') !== normalize(command.body)) throw new Error("B 站简介未正确保存，已停止投稿");
    if (!hasCover(doc)) throw new Error("B 站封面尚未生成，已停止投稿");
    const options = validateBilibiliOptions(command.bilibili);
    if (unique<HTMLInputElement>(doc, DECLARATION)?.value !== options.declaration || unique(doc, '.video-human-type .select-item-cont')?.textContent?.trim() !== options.category) throw new Error("B 站分区或创作声明与任务不一致");
    const tags = [...doc.querySelectorAll('.tag-container .label-item-v2-content')].map(el => el.textContent?.trim()).sort();
    const expected = (command.hashtags ?? []).map(tag => tag.replace(/^#/, '').trim()).sort();
    if (JSON.stringify(tags) !== JSON.stringify(expected)) throw new Error("B 站标签与任务不一致");
    const button = unique<HTMLElement>(doc, '.submit-container .submit-add');
    if (!button || !visible(button) || button.textContent?.trim() !== '立即投稿' || button.getAttribute('aria-disabled') === 'true' || button.classList.contains('disabled')) throw new Error("未找到唯一可用的 B 站立即投稿按钮");
    return button;
  },
  async inspect() { return { pending: 'elsewhere', detail: '当前仍在 B 站投稿页，请到稿件管理页核对' }; },
};

/** 只认平台给出的 BV 链接；草稿编辑链接不能用作投稿回执。 */
function publicVideoUrl(href: string): string | null {
  try {
    const url = new URL(href, 'https://member.bilibili.com');
    const match = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/);
    return url.protocol === 'https:' && ['www.bilibili.com', 'bilibili.com'].includes(url.hostname) && match ? `https://www.bilibili.com/video/${match[1]}/` : null;
  } catch { return null; }
}
function cardDate(value: string): number | null {
  const match = value.trim().match(/^(\d{4})年(\d{1,2})月(\d{1,2})日\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return null;
  const time = Date.parse(`${match[1]}-${match[2]!.padStart(2,'0')}-${match[3]!.padStart(2,'0')}T${match[4]}:${match[5]}:${match[6]}+08:00`);
  return Number.isFinite(time) ? time : null;
}
/** 平台切换 URL 后可能保留旧的激活筛选；通过可见控件切换，核对仍只读。 */
export function selectBilibiliReceiptFilter(doc: Document): void {
  const group = new URL(doc.URL).searchParams.get('group');
  const label = group === 'pubed' ? '已通过' : group === 'is_pubing' ? '进行中' : group === 'not_pubed' ? '未通过' : null;
  if (!label) throw new Error('B 站稿件筛选不明确');
  const tabs = [...doc.querySelectorAll<HTMLElement>('.split-item .txt-item')].filter(el => visible(el) && (el.textContent?.trim().startsWith(label) || (group === 'pubed' && /^已发布\s+\d+$/.test(el.textContent?.trim() ?? ''))));
  if (!tabs.length) return; // 控件尚在加载，交由后续核对重试。
  if (tabs.length !== 1) throw new Error('B 站稿件筛选控件不唯一');
  const selected = doc.querySelector('.split-item .txt-item.current');
  if (selected ? selected !== tabs[0] : !tabs[0]!.closest('.split-item')?.classList.contains('active')) tabs[0]!.click();
}
export const bilibiliManagePage: PublishPageAdapter = {
  matches: (origin, pathname) => origin === 'https://member.bilibili.com' && pathname.replace(/\/$/, '') === BILIBILI_MANAGE_PATH,
  submissionDone: () => false,
  async prepare() { throw new Error('稿件管理页不能投稿'); },
  async fill() { throw new Error('稿件管理页不能填写'); },
  check() { throw new Error('稿件管理页不能提交'); },
  async inspect(doc, command, ctx) {
    identity(command, ctx);
    if (!command.submittedAt) return { pending: 'no-match', detail: '缺少本次投稿时间，无法认领 B 站稿件' };
    const currentTabs = [...doc.querySelectorAll('.split-item .txt-item.current')].filter(visible);
    const tabs = currentTabs.length ? currentTabs : [...doc.querySelectorAll('.split-item.active .txt-item')].filter(visible);
    if (tabs.length !== 1) return { pending: 'no-match', detail: 'B 站稿件列表没有唯一的审核状态筛选' };
    const state = tabs[0]!.textContent?.trim() ?? '';
    const group = new URL(doc.URL).searchParams.get('group');
    const label = group === 'pubed' ? '已通过' : group === 'is_pubing' ? '进行中' : group === 'not_pubed' ? '未通过' : null;
    if (!label || !state.startsWith(label)) return { pending: 'no-match', detail: 'B 站审核筛选仍在切换，等待列表更新' };
    if (!doc.querySelector('.article-card') && !(doc.body.innerText ?? doc.body.textContent ?? '').includes('一个稿件都没有')) return { pending: 'no-match', detail: 'B 站稿件列表尚未完成加载' };
    const cards = [...doc.querySelectorAll('.article-card')].filter(card => {
      const titles = [...card.querySelectorAll<HTMLAnchorElement>('.meta-title a.name[href]')];
      const dates = [...card.querySelectorAll('.pubdate .date')];
      if (titles.length !== 1 || dates.length !== 1 || titles[0]!.textContent?.trim() !== command.title.trim()) return false;
      const time = cardDate(dates[0]!.textContent ?? '');
      const url = publicVideoUrl(titles[0]!.getAttribute('href') ?? '');
      return !!url && (!command.noteUrl || publicVideoUrl(command.noteUrl) === url) && time !== null && time >= command.submittedAt! - 60_000 && time <= command.submittedAt! + 30 * 60_000;
    });
    if (cards.length !== 1) return { pending: 'no-match', detail: `B 站当前列表中标题、投稿时间与链接匹配的稿件有 ${cards.length} 条，需要唯一回执` };
    const link = cards[0]!.querySelector<HTMLAnchorElement>('.meta-title a.name[href]')!;
    const noteUrl = publicVideoUrl(link.getAttribute('href')!)!;
    if (/^已通过\s+\d+$/.test(state)) return { phase: 'published', noteUrl, message: '已在 B 站已通过列表核对同一稿件及 BV 链接' };
    if (/^进行中\s+\d+$/.test(state)) return { phase: 'reviewing', noteUrl, message: 'B 站已接收同一稿件，正在转码或审核' };
    if (/^未通过\s+\d+$/.test(state)) return { phase: 'needs_action', noteUrl, message: 'B 站同一稿件审核未通过，请在稿件管理页查看原因' };
    return { pending: 'no-match', detail: '当前列表无法确认 B 站稿件的审核状态' };
  },
};
