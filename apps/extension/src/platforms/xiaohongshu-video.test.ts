// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PublishCommand } from '../../../../packages/core/src/publishing/schedule/extension-publish';
import { checkXhsVideo, fillXhsVideo, prepareXhsVideo, xhsVideoInput } from './xiaohongshu-video';
import { pageFor } from './publish-page';

const command: PublishCommand = { channel: 'xiaohongshu', jobId: 'j', executionId: 'video-run', expectedAccountId: 'a'.repeat(24), title: '我的一天', body: '回家做饭。\n\n#日常', format: 'video_script', images: [{name: 'clip.mp4', mime: 'video/mp4', size: 4, kind: 'video'}], manualSubmit: true };
const file = () => new File(['test'], 'clip.mp4', {type: 'video/mp4'});
// 来自 2026-10-28 创作者页的最小脱敏结构；不含账号、素材 URL 或平台脚本。
const ready = '<div class="preview-new"><div class="left"><div class="name">clip.mp4</div><div class="operator"><div class="stage"><div>视频分辨率较低，建议上传1080P及以上分辨率的视频，有利于提升观看时长</div></div></div></div></div>';
let input: HTMLInputElement;
let run = 0;
beforeEach(() => {
  command.executionId = `video-run-${++run}`;
  document.body.innerHTML = '<div class="video-plugin-title">视频文件<span class="video-plugin-title-action">重新上传</span></div><div class="cover-container"><input type="file" class="upload-input" accept=".mp4,.mov,.flv,.f4v,.mkv,.rm,.rmvb,.m4v,.mpg,.mpeg,.ts"></div><input placeholder="填写标题会有更多赞哦"><div role="textbox" contenteditable="true" class="tiptap ProseMirror"></div><button>发布</button>';
  input = document.querySelector('input[type=file]')!;
  Object.defineProperty(input, 'files', { writable: true, value: null });
  vi.stubGlobal('DataTransfer', class { files: File[] = []; items = { add: (file: File) => this.files.push(file) }; });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: (_name: string, _ui: boolean, html: string) => { document.querySelector('[contenteditable]')!.innerHTML = html; return true; } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); Reflect.deleteProperty(document, 'execCommand'); });
const identity = () => command.expectedAccountId;
function complete() { document.querySelector('.cover-container')!.insertAdjacentHTML('beforeend', ready); }
it('上传当前 MP4 后填写标题配文；页面适配与核对都不会点击发布', async () => {
  const click = vi.fn(); document.querySelector('button')!.addEventListener('click', click);
  input.addEventListener('change', complete);
  const page = pageFor('https://creator.xiaohongshu.com', '/publish/publish')!;
  await page.prepare(document, command, {creatorId: identity});
  await page.fill(document, command, [file()], {creatorId: identity});
  expect(page.check(document, command, {creatorId: identity})).toBe(document.querySelector('button'));
  expect(document.querySelector<HTMLInputElement>('input[placeholder]')!.value).toBe(command.title);
  expect(document.querySelector('[contenteditable]')!.textContent).toBe('回家做饭。#日常');
  expect(input.files?.[0]?.name).toBe('clip.mp4');
  expect(click).not.toHaveBeenCalled();
  expect(() => checkXhsVideo(document, {...command, executionId: 'other'}, identity)).toThrow('本次视频');
});
it('已存在的视频和文案不被覆盖，也不能认领为本次上传', async () => {
  complete();
  await expect(prepareXhsVideo(document, command, identity)).rejects.toThrow('已有素材');
  await expect(fillXhsVideo(document, command, [file()], identity)).rejects.toThrow('已有素材');
  expect(() => checkXhsVideo(document, command, identity)).toThrow('本次视频');
  document.querySelector('.preview-new')!.remove();
  document.querySelector<HTMLInputElement>('input[placeholder]')!.value = '用户原稿';
  await expect(prepareXhsVideo(document, command, identity)).rejects.toThrow('已有文案');
});
it('上传中、转码中及名称不符都不能进入填写；状态变为本次预览后才继续', async () => {
  input.addEventListener('change', () => { complete(); document.querySelector('.preview-new')!.className = 'uploading'; });
  let filled = false;
  const pending = fillXhsVideo(document, command, [file()], identity).then(() => { filled = true; });
  await Promise.resolve(); expect(filled).toBe(false);
  document.querySelector('.uploading')!.className = 'transcoding';
  await Promise.resolve(); expect(filled).toBe(false);
  document.querySelector('.transcoding')!.className = 'preview-new';
  document.querySelector('.name')!.textContent = 'other.mp4';
  await Promise.resolve(); expect(filled).toBe(false);
  document.querySelector('.name')!.textContent = 'clip.mp4';
  await pending;
  expect(checkXhsVideo(document, command, identity)).toBeTruthy();
  document.querySelector('.preview-new')!.className = 'fail';
  expect(() => checkXhsVideo(document, command, identity)).toThrow('上传失败');
});
it('上传失败立即停止，不等待超时或填写文案', async () => {
  input.addEventListener('change', () => { document.querySelector('.cover-container')!.insertAdjacentHTML('beforeend', '<div class="fail">上传失败</div>'); });
  await expect(fillXhsVideo(document, command, [file()], identity)).rejects.toThrow('上传失败');
  expect(document.querySelector<HTMLInputElement>('input[placeholder]')!.value).toBe('');
});
it('账户变化或填写后被修改时不允许提交', async () => {
  input.addEventListener('change', complete);
  await fillXhsVideo(document, command, [file()], identity);
  expect(() => checkXhsVideo(document, command, () => 'b'.repeat(24))).toThrow('不一致');
  document.querySelector<HTMLInputElement>('input[placeholder]')!.value = '其他标题';
  expect(() => checkXhsVideo(document, command, identity)).toThrow('标题');
  document.querySelector<HTMLInputElement>('input[placeholder]')!.value = command.title;
  document.querySelector('[contenteditable]')!.textContent = '其他配文';
  expect(() => checkXhsVideo(document, command, identity)).toThrow('配文');
});
it('错误文件、混合图片、非 MP4 和图片入口不能用于视频上传', async () => {
  await expect(fillXhsVideo(document, command, [new File(['x'], 'other.mp4', {type:'video/mp4'})], identity)).rejects.toThrow('素材不一致');
  await expect(prepareXhsVideo(document, {...command, images: [...command.images, {name:'cover.png',mime:'image/png',size:1}]}, identity)).rejects.toThrow('不能混入图片');
  await expect(prepareXhsVideo(document, {...command, images: [{...command.images[0]!,mime:'video/webm'}]}, identity)).rejects.toThrow('MP4');
  input.accept = 'image/*'; expect(xhsVideoInput(document)).toBeNull();
  input.accept = '.mp4'; input.parentElement!.append(input.cloneNode());
  expect(() => xhsVideoInput(document)).toThrow('不唯一');
});
