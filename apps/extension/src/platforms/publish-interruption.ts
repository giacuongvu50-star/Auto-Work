import type { Channel } from '../../../../packages/core/src/types';

/** Only describe a visible platform challenge; never read codes or interact with it. */
export function publishInterruption(doc: Document, channel: Channel): string | null {
  if (channel !== 'bilibili' && channel !== 'douyin' && channel !== 'xiaohongshu') return null;
  const visible = (el: Element) => {
    if (!el.getClientRects().length) return false;
    for (let current: Element | null = el; current; current = current.parentElement) {
      const style = doc.defaultView?.getComputedStyle(current);
      if (current.matches('[hidden],[aria-hidden="true"]') || style?.display === 'none' || style?.visibility === 'hidden' || style?.opacity === '0') return false;
    }
    return true;
  };
  const platform = channel === 'bilibili' ? 'B站' : channel === 'douyin' ? '抖音' : '小红书';
  const failure = channel === 'xiaohongshu' && [...doc.querySelectorAll<HTMLElement>('[role=alert],.el-message,.creator-publish-toast')].find(el => /发布失败|提交失败|操作频繁|稍后再试/.test(el.textContent ?? '') && visible(el));
  if (failure) return `小红书提示：${failure.textContent?.trim().slice(0, 100)}。已保留投稿页，请核对平台结果，不会自动重发`;
  const challenge = [...doc.querySelectorAll<HTMLElement>('div,span,p,h1,h2,h3')].some(el => {
    // User copy, hidden templates and ordinary mentions of verification are not challenges.
    if (el.children.length || !/^(?:请完成短信验证|请完成安全验证|安全验证|请拖动滑块完成拼图|拖动滑块完成验证)$/.test(el.textContent?.trim() ?? '')) return false;
    return !el.closest('[contenteditable],textarea,input,.ql-editor,script,style,template') && visible(el);
  });
  const sms = channel === 'bilibili' && [...doc.querySelectorAll('.sms-upstream-confirm')].some(visible);
  return challenge || sms ? `${platform}要求安全验证，已保留当前页面；请在平台完成验证后核对结果，不要重新投稿` : null;
}

export function assertNoPublishInterruption(doc: Document, channel: Channel): void {
  const message = publishInterruption(doc, channel);
  if (message) throw new Error(message);
}
