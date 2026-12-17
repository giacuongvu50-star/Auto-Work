import { expect,it } from 'vitest';
import { GUIDE_STAGES, type WorkbenchGuide } from './workbench-guide';
import { guideHelp } from './guide-help';
import { workbenchGuidePrompt } from '../prompts/workbench-guide';
it.each(GUIDE_STAGES)('$label 提供明确的完成去向和示例或核对依据',({id})=>{
 const help=guideHelp({stage:id} as WorkbenchGuide);expect(help.outcome.length).toBeGreaterThan(10);expect(!!help.example||!!help.checks?.length).toBe(true);
});
it('第一篇建议不直接生成月计划，示例与真实资料分离',()=>{
 const help=guideHelp({stage:'plan'} as WorkbenchGuide);expect(help.suggestion).toContain('等我选择');expect(help.suggestion).toContain('不要生成整月计划');
 const prompt=workbenchGuidePrompt({stage:'plan'} as WorkbenchGuide);expect(prompt).toContain('示例仅用于解释如何回答');expect(prompt).toContain('等用户选择');
});
