import { expect, it } from 'vitest';
import { buildCopyOptimizationInstruction, copyOptimizationConfig, type CopyOptimizationContext } from './copyOptimization';

it.each<CopyOptimizationContext>(['personal', 'product', 'personal_video', 'product_video'])('全部选项与最长补充不超过接口长度：%s', context => {
  const config=copyOptimizationConfig(context);
  const instruction=buildCopyOptimizationInstruction(context, config.choices.map(c=>c.id), false, '字'.repeat(1200));
  expect(instruction.length).toBeLessThanOrEqual(2000);
  expect(instruction).toContain('用户补充要求（优先遵循）：');
});
it('个人图文没有视频和营销方向，产品视频兼顾镜头与产品事实', () => {
  expect(copyOptimizationConfig('personal').choices.map(c=>c.id)).not.toEqual(expect.arrayContaining(['shots','value']));
  expect(copyOptimizationConfig('product_video').choices.map(c=>c.id)).toEqual(expect.arrayContaining(['shots','sound','value','action']));
});
it('自动判断和仅补充输入仍携带当前创作类型，忽略不适用的旧选项', () => {
  const auto=buildCopyOptimizationInstruction('personal_video',['value'],true,'');
  expect(auto).toContain('自行判断');
  expect(auto).toContain('镜头、动作、声音和节奏');
  expect(auto).not.toContain('产品卖点：');
  expect(buildCopyOptimizationInstruction('personal_video',['value'],false,'')).toBe('');
  expect(buildCopyOptimizationInstruction('personal_video',[],false,'不露脸')).toContain('当前是个人起号创作');
});
