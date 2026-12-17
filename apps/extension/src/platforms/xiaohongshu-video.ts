import type { PublishCommand } from '../../../../packages/core/src/publishing/schedule/extension-publish';
import { PublishPageLoading, reachableUploadTab, verifyPublishAccount, visible, waitPublishCondition } from './xiaohongshu-publish';
import { normalizeEditorText, readEditorText, writeEditorText } from './richtext';
import { findPublishButton } from './publish-button';

const TITLE = 'input[placeholder*="标题"]';
const EDITOR = '[contenteditable="true"][role="textbox"]';
const uploads = new WeakMap<Document, { executionId: string; name: string }>();

export function isXhsVideo(command: PublishCommand): boolean {
  return command.format === 'video_script' || command.images.some(media => media.kind === 'video');
}
function unique<T extends Element>(doc: Document, selector: string): T | null {
  const candidates = [...doc.querySelectorAll<T>(selector)].filter(visible);
  if (candidates.length > 1) throw new Error('小红书视频控件不唯一，已停止操作');
  return candidates[0] ?? null;
}
function validate(command: PublishCommand) {
  const video = command.images[0];
  if (command.images.length !== 1 || !video || video.kind !== 'video' || video.mime !== 'video/mp4' || video.size <= 0 || !/\.mp4$/i.test(video.name)) throw new Error('小红书视频需要一段 MP4 文件，不能混入图片');
  if (command.format && command.format !== 'video_script') throw new Error('小红书视频的内容形式不一致');
  if (!command.title.trim() || [...command.title].length > 20 || [...command.body].length > 1000) throw new Error('小红书标题最多 20 字，配文含话题最多 1000 字');
}
export function xhsVideoInput(doc: Document): HTMLInputElement | null {
  const inputs = [...doc.querySelectorAll<HTMLInputElement>('input[type="file"]')].filter(input => {
    const types = input.accept.toLowerCase().split(',').map(type => type.trim());
    return !input.disabled && visible(input.parentElement ?? input) && !input.closest('[hidden], [aria-hidden="true"]')
      && types.some(type => type === '.mp4' || type === 'video/mp4' || type === 'video/*')
      && types.every(type => /^video\//.test(type) || /^\.(mp4|mov|flv|f4v|mkv|rm|rmvb|m4v|mpg|mpeg|ts|webm)$/.test(type));
  });
  if (inputs.length > 1) throw new Error('小红书视频上传入口不唯一');
  return inputs[0] ?? null;
}
function assertBlank(doc: Document) {
  if (unique(doc, '.cover-container .preview-new, .cover-container .uploading, .cover-container .transcoding, .cover-container .fail, .img-preview-area')) throw new Error('小红书编辑页已有素材，请打开空白发布页，避免覆盖草稿');
  const title = unique<HTMLInputElement>(doc, TITLE);
  const editor = unique<HTMLElement>(doc, EDITOR);
  if (title?.value.trim() || editor && readEditorText(editor).trim()) throw new Error('小红书编辑页已有文案，请打开空白发布页，避免覆盖草稿');
}
/** 2026-10-28 实页：preview-new 是上传、转码后的预览状态；转码中和失败各有独立容器。 */
function uploadComplete(doc: Document, command: PublishCommand): boolean {
  const run = uploads.get(doc);
  if (!run || run.executionId !== command.executionId) return false;
  const container = unique<HTMLElement>(doc, '.cover-container');
  if (!container) return false;
  if (container.querySelector('.fail')) throw new Error('小红书视频上传失败，请在原页面查看原因');
  if (container.querySelector('.uploading, .transcoding, [aria-busy="true"]')) return false;
  const preview = unique<HTMLElement>(doc, '.cover-container .preview-new');
  const name = preview?.querySelector('.name')?.textContent?.trim();
  return name === run.name && !!preview?.querySelector('.stage') && !!unique(doc, '.video-plugin-title .video-plugin-title-action');
}
export async function prepareXhsVideo(doc: Document, command: PublishCommand, identity?: () => string | null) {
  validate(command);
  let selected = false;
  await waitPublishCondition(() => {
    try { verifyPublishAccount(doc, command.expectedAccountId, identity); }
    catch (error) { if (error instanceof PublishPageLoading) return false; throw error; }
    assertBlank(doc);
    if (xhsVideoInput(doc)) return true;
    if (!selected) {
      const candidates = [...doc.querySelectorAll<HTMLElement>('.creator-tab, [role="tab"]')].filter(el => visible(el) && el.textContent?.trim() === '上传视频');
      const tabs = candidates.length > 1 ? candidates.filter(reachableUploadTab) : candidates;
      if (tabs.length === 1) { tabs[0]!.click(); selected = true; }
    }
    return false;
  }, 30_000, () => '小红书视频上传入口或当前账号尚未就绪，请打开空白视频发布页');
}
export async function fillXhsVideo(doc: Document, command: PublishCommand, files: File[], identity?: () => string | null) {
  validate(command);
  verifyPublishAccount(doc, command.expectedAccountId, identity);
  assertBlank(doc);
  const file = files[0], expected = command.images[0]!;
  if (files.length !== 1 || !file || file.name !== expected.name || file.size !== expected.size || file.type !== expected.mime) throw new Error('小红书收到的视频与本次任务素材不一致');
  const input = xhsVideoInput(doc);
  if (!input) throw new Error('未找到小红书视频上传入口');
  const transfer = new DataTransfer(); transfer.items.add(file);
  uploads.set(doc, { executionId: command.executionId, name: file.name });
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await waitPublishCondition(() => {
    verifyPublishAccount(doc, command.expectedAccountId, identity);
    return uploadComplete(doc, command) && !!unique(doc, TITLE) && !!unique(doc, EDITOR);
  }, 10 * 60_000, () => '本次小红书视频尚未上传或转码完成，请查看原发布页');
  const title = unique<HTMLInputElement>(doc, TITLE)!;
  Object.getOwnPropertyDescriptor(doc.defaultView!.HTMLInputElement.prototype, 'value')?.set?.call(title, command.title);
  title.dispatchEvent(new Event('input', { bubbles: true }));
  title.dispatchEvent(new Event('change', { bubbles: true }));
  writeEditorText(unique<HTMLElement>(doc, EDITOR)!, command.body);
}
/** 只返回按钮，点击由发布编排统一执行；manualSubmit 会停在核对阶段。 */
export function checkXhsVideo(doc: Document, command: PublishCommand, identity?: () => string | null): HTMLElement {
  validate(command);
  verifyPublishAccount(doc, command.expectedAccountId, identity);
  if (!uploadComplete(doc, command)) throw new Error('小红书本次视频未确认上传完成');
  if (unique<HTMLInputElement>(doc, TITLE)?.value !== command.title) throw new Error('小红书视频标题没有正确保存');
  const editor = unique<HTMLElement>(doc, EDITOR);
  if (!editor || readEditorText(editor) !== normalizeEditorText(command.body)) throw new Error('小红书视频配文没有正确保存');
  return findPublishButton(doc);
}
