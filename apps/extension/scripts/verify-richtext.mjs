import { build } from 'esbuild';
import { chromium } from 'playwright-core';
await build({ stdin: { contents: "export * from './apps/extension/src/platforms/richtext'; export {checkPublish} from './apps/extension/src/platforms/xiaohongshu-publish';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'iife', globalName: 'Fixture', outfile: 'out/richtext-fixture.js' });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  await page.route('**/*', route => route.abort());
  await page.setContent('<div contenteditable="true" class="ProseMirror" style="white-space:pre-wrap"></div><input placeholder="标题" value="标题"><div class="img-preview-area"><div class="pr"></div></div><button>发布</button>');
  await page.addScriptTag({ path: 'out/richtext-fixture.js' });
  const result = await page.evaluate(async () => {
    const editor = document.querySelector('.ProseMirror');
    const bodies = ['第一段\n\n第二段\n第三行', '\n首段\n\n末段\n', '  空格 & <b>文字</b> 😀\n中文'];
    let inputs = 0; editor.addEventListener('input', () => inputs++);
    for (const body of bodies) {
      Fixture.writeEditorText(editor, body);
      await new Promise(resolve => setTimeout(resolve, 100));
      if (Fixture.readEditorText(editor) !== body) throw new Error(JSON.stringify({expected: body, actual: Fixture.readEditorText(editor), html: editor.innerHTML}));
    }
    const command = { expectedAccountId: 'a'.repeat(24), title: '标题', body: bodies[2], images: [{}] };
    let clicked = 0; document.querySelector('button').addEventListener('click', () => clicked++);
    Fixture.checkPublish(document, command, () => command.expectedAccountId).click();
    editor.querySelector('p').textContent = '被截断';
    let rejected = false; try { Fixture.checkPublish(document, command, () => command.expectedAccountId); } catch { rejected = true; }
    if (clicked !== 1 || !rejected || inputs < bodies.length) throw new Error('提交校验或原生输入事件验证失败');
    Fixture.writeEditorText(editor, bodies[2]);
    document.querySelector('button').remove();
    const widget = document.createElement('xhs-publish-btn');
    widget.setAttribute('is-publish', 'true'); widget.setAttribute('submit-disabled', 'false'); document.body.append(widget);
    const root = widget.attachShadow({mode: 'open'}); root.innerHTML = '<button>发 布</button>';
    let widgetClicks = 0; root.querySelector('button').addEventListener('click', () => widgetClicks++);
    Fixture.checkPublish(document, command, () => command.expectedAccountId).click();
    widget.setAttribute('submit-disabled', 'true');
    let disabledRejected = false; try { Fixture.checkPublish(document, command, () => command.expectedAccountId); } catch { disabledRejected = true; }
    if (widgetClicks !== 1 || !disabledRejected) throw new Error('发布组件验证失败');
    return { samples: bodies.length, inputs, clicked, truncationRejected: rejected, widgetClicks, disabledRejected };
  });
  console.log(JSON.stringify(result));
} finally { await browser.close(); }
