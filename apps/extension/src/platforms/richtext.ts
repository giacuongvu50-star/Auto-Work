export function normalizeEditorText(text: string) {
  return text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
}

const blockTags = /^(P|DIV|LI|H[1-6]|BLOCKQUOTE|PRE)$/;

/** 保留空段落；空段落中的 br 和 ProseMirror 占位 br 不再额外增加换行。 */
export function readEditorText(editor: HTMLElement): string {
  function read(parent: Node): string {
    const children = [...parent.childNodes];
    const meaningful = children.filter(node => node.nodeType !== 8);
    let result = '', previousBlock = false, seen = false;
    for (const child of meaningful) {
      const element = child.nodeType === 1 ? child as Element : null;
      if (element?.matches('br.ProseMirror-trailingBreak')) continue;
      const block = !!element && blockTags.test(element.tagName);
      if (seen && (block || previousBlock)) result += '\n';
      if (element?.tagName === 'BR') {
        if (meaningful.length !== 1) result += '\n';
      } else result += element ? read(child) : child.textContent ?? '';
      seen = true; previousBlock = block;
    }
    return result;
  }
  return normalizeEditorText(read(editor));
}

export function writeEditorText(editor: HTMLElement, text: string) {
  const doc = editor.ownerDocument;
  if (typeof doc.execCommand !== 'function') throw new Error('当前浏览器不支持正文段落写入，请使用新版 Chrome 或 Edge');
  const container = doc.createElement('div');
  for (const line of normalizeEditorText(text).split('\n')) {
    const paragraph = doc.createElement('p');
    if (line) paragraph.textContent = line;
    else paragraph.append(doc.createElement('br'));
    container.append(paragraph);
  }
  editor.focus();
  const selection = doc.getSelection();
  if (!selection) throw new Error('无法选中正文编辑区域');
  const range = doc.createRange(); range.selectNodeContents(editor);
  selection.removeAllRanges(); selection.addRange(range);
  let sawInput = false;
  const onInput = () => { sawInput = true; };
  editor.addEventListener('input', onInput);
  let inserted = false;
  try { inserted = doc.execCommand('insertHTML', false, container.innerHTML); }
  finally { editor.removeEventListener('input', onInput); }
  if (!inserted) throw new Error('浏览器未接受正文段落写入，已停止发布');
  if (!sawInput) editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: null }));
}
