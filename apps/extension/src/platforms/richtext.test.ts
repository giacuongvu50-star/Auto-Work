// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { readEditorText, writeEditorText } from './richtext';
afterEach(() => Reflect.deleteProperty(document, 'execCommand'));
it.each([
  ['<p>第一段</p><p><br></p><p>第二段</p>', '第一段\n\n第二段'],
  ['<p>第一行<br>第二行<br class="ProseMirror-trailingBreak"></p>', '第一行\n第二行'],
  ['<p><br></p><p>正文</p><p><br></p>', '\n正文\n'],
  ['<div>第一行</div><div><br></div><div>第二行</div>', '第一行\n\n第二行'],
  ['<p><strong>加粗</strong>与<span>普通文字</span></p>', '加粗与普通文字'],
])('读取编辑器结构而不丢失段落', (html, expected) => {
  const editor = document.createElement('div'); editor.innerHTML = html;
  expect(readEditorText(editor)).toBe(expected);
});
it('写入保留空行及特殊字符，用户 HTML 作为文字处理', () => {
  document.body.innerHTML = '<div contenteditable="true"></div>';
  const editor = document.querySelector('div')!;
  let inputEvents = 0; editor.addEventListener('input', () => inputEvents++);
  Object.defineProperty(document, 'execCommand', { configurable: true, value: (name: string, _ui: boolean, html: string) => {
    expect(name).toBe('insertHTML'); editor.innerHTML = html; return true;
  } });
  writeEditorText(editor, '段一\r\n\r\n<img src=x onerror=bad()> & 😀\r\n');
  expect(editor.querySelector('img')).toBeNull();
  expect(readEditorText(editor)).toBe('段一\n\n<img src=x onerror=bad()> & 😀\n');
  expect(inputEvents).toBe(1);
});
it('编辑命令拒绝时停止，不直接修改 DOM 假装成功', () => {
  document.body.innerHTML = '<div contenteditable="true">旧内容</div>';
  Object.defineProperty(document, 'execCommand', { configurable: true, value: () => false });
  const editor = document.querySelector('div')!;
  expect(() => writeEditorText(editor, '新内容')).toThrow('未接受');
  expect(editor.textContent).toBe('旧内容');
});
