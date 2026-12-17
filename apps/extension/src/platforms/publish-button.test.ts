// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { findPublishButton } from './publish-button';
afterEach(() => vi.unstubAllGlobals());
it('普通按钮支持文字间排版空白，不选择其他 submit', () => {
  document.body.innerHTML = '<button type="submit">暂存离开</button><button> 发 布 </button>';
  expect(findPublishButton(document)).toBe(document.querySelectorAll('button')[1]);
});
it.each(['open', 'closed'] as const)('找到 %s shadow 组件内部按钮并触发其处理器', mode => {
  document.body.innerHTML = '<xhs-publish-btn is-publish="true" submit-disabled="false"></xhs-publish-btn>';
  const widget = document.querySelector<HTMLElement>('xhs-publish-btn')!;
  const root = widget.attachShadow({mode});
  root.innerHTML = '<button>暂存离开</button><button><span>发 布</span></button>';
  if (mode === 'closed') vi.stubGlobal('chrome', { dom: { openOrClosedShadowRoot: (element: HTMLElement) => element === widget ? root : null } });
  const click = vi.fn(); root.querySelectorAll('button')[1].addEventListener('click', click);
  findPublishButton(document).click(); expect(click).toHaveBeenCalledTimes(1);
});
it.each(['submit-disabled="true"', 'is-publish="false"', 'aria-disabled="true"'])('组件被禁用或并非发布：%s', attributes => {
  document.body.innerHTML = `<xhs-publish-btn ${attributes}><button>发布</button></xhs-publish-btn>`;
  expect(() => findPublishButton(document)).toThrow('尚未就绪');
});
it('内部按钮被禁用不能通过组件绕过', () => {
  document.body.innerHTML = '<xhs-publish-btn is-publish="true"></xhs-publish-btn>';
  document.querySelector('xhs-publish-btn')!.attachShadow({mode:'open'}).innerHTML = '<button disabled><span>发布</span></button>';
  expect(() => findPublishButton(document)).toThrow('尚未就绪');
});
it('两个真实发布按钮有歧义时停止', () => {
  document.body.innerHTML = '<button>发布</button><button>发布</button>';
  expect(() => findPublishButton(document)).toThrow('发现 2 个');
});
