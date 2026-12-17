// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { assertNoPublishInterruption, publishInterruption } from './publish-interruption';
import { douyinPublishPage } from './douyin-publish';

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });
function show(html: string) {
  document.body.innerHTML = html;
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as never);
}
it('识别B站实际短信控件，不收集手机号或验证码', () => {
  show('<div>请完成短信验证</div><div>123456</div><div class="sms-upstream-confirm">我已发送</div>');
  expect(publishInterruption(document, 'bilibili')).toContain('B站要求安全验证');
  expect(publishInterruption(document, 'bilibili')).not.toContain('123456');
});
it('隐藏的历史弹窗和编辑正文不当作验证', () => {
  show('<div hidden><div class="sms-upstream-confirm">我已发送</div></div><div style="display:none"><div>安全验证</div></div><div contenteditable="true"><p>安全验证</p></div><div>介绍安全验证的设计</div>');
  expect(publishInterruption(document, 'bilibili')).toBeNull();
  expect(publishInterruption(document, 'douyin')).toBeNull();
});
it('抖音在提交前出现验证时不返回发布按钮', () => {
  show('<div>安全验证</div><button>发布</button>');
  expect(() => assertNoPublishInterruption(document, 'douyin')).toThrow('抖音要求安全验证');
  expect(() => douyinPublishPage.check(document, {} as never, { creatorId: () => null })).toThrow('抖音要求安全验证');
});
it('小红书可见发布失败立即报告，正文提及失败不误判',()=>{
 show('<div contenteditable="true">发布失败的处理方法</div>');
 expect(publishInterruption(document,'xiaohongshu')).toBeNull();
 show('<div role="alert">发布失败，请稍后再试</div>');
 expect(publishInterruption(document,'xiaohongshu')).toContain('发布失败，请稍后再试');
});
