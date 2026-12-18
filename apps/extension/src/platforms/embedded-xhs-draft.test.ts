// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://creator.xiaohongshu.com/publish/publish"}
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fill, verify } from './embedded-xhs-draft';
import { checkPublish } from './xiaohongshu-publish';

const command = {
  jobId: 'draft', executionId: 'fill', channel: 'xiaohongshu' as const,
  title: '提醒', body: '记住偏好\n\n#咖啡',
  expectedAccountId: 'a'.repeat(24),
  images: Array.from({ length: 4 }, (_, i) => ({ name: i + '.png', mime: 'image/png', size: 1 })),
};
const data = ['YQ==', 'Yg==', 'Yw==', 'ZA=='];
const upload = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  upload.mockClear();
  document.body.innerHTML = '<div class="user-info"><span class="name-box">本人</span></div>' +
    '<input type="file" accept="image/*"><input placeholder="标题"><div class="ProseMirror" contenteditable="true"></div>';
  const input = document.querySelector<HTMLInputElement>('input')!;
  Object.defineProperty(input, 'files', { writable: true, value: null });
  vi.stubGlobal('DataTransfer', class { files: File[] = []; items = { add: (f: File) => this.files.push(f) }; });
  input.onchange = () => {
    upload(Array.from(input.files!, f => f.name));
    document.body.insertAdjacentHTML('beforeend', '<div class="img-preview-area">' + '<div class="pr"></div>'.repeat(4) + '</div>');
  };
  Object.defineProperty(document, 'execCommand', { configurable: true, value: (_name: string, _ui: boolean, html: string) => {
    document.querySelector('.ProseMirror')!.innerHTML = html; return true;
  } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'execCommand');
  document.body.innerHTML = '';
});

it('waits for the account header and verifies the draft without a submit control', async () => {
  document.querySelector('.name-box')!.textContent = '';
  setTimeout(() => { document.querySelector('.name-box')!.textContent = '本人'; }, 120);
  const pending = fill(command, '本人', data);
  await vi.advanceTimersByTimeAsync(1100);
  expect(await pending).toBe(4);
  expect(upload).toHaveBeenCalledWith(command.images.map(i => i.name));
  expect(() => checkPublish(document, command, () => command.expectedAccountId)).toThrow();
  await expect(fill(command, '本人', data)).rejects.toThrow('已有内容');
  expect(upload).toHaveBeenCalledTimes(1);
  document.querySelector('.ProseMirror')!.textContent = 'changed';
  expect(() => verify(command, '本人')).toThrow('正文');
});

it('leaves another account and existing text untouched', async () => {
  await expect(fill(command, '另一账号', data)).rejects.toThrow('账号已变化');
  document.querySelector<HTMLInputElement>('input[placeholder]')!.value = '原有标题';
  await expect(fill(command, '本人', data)).rejects.toThrow('已有内容');
  expect(upload).not.toHaveBeenCalled();
});
