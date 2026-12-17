import {expect,it} from 'vitest';
import {parseAccountTask,accountTaskGuidance} from './account-task';
export const accountInput={profileId:'p',requestId:'request',topic:'整理作品集的第一步',experience:'整理自己的作品集',audience:'应届生',resources:'已有过程截图',minutes:15,date:'2026-10-23',platform:'xiaohongshu',presence:'hands'};
it('15分钟限制进入真实生成条件，且不要求配音或补拍',()=>{
 const parsed=parseAccountTask(accountInput),g=accountTaskGuidance(parsed);
 expect(g.preferences).toContain('只讲一个步骤');expect(g.preferences).toContain('不安排补拍');expect(g.presence).toBe('hands');expect(g.purpose).toBe('account');
});
it.each([{date:'2026-02-30'},{minutes:0},{minutes:120},{experience:' '},{topic:' '},{platform:'weibo'},{presence:'clone'},{requestId:'../x'}])('拒绝无效或超范围输入 %j',patch=>{expect(()=>parseAccountTask({...accountInput,...patch})).toThrow();});
it('没有观察仍可继续试做，回答型任务必须有真实问题',()=>{
 expect(parseAccountTask({...accountInput,experiment:'continue',observation:''}).observation).toBeUndefined();
 expect(()=>parseAccountTask({...accountInput,experiment:'answer',observation:' '})).toThrow('真实问题');
 expect(accountTaskGuidance(parseAccountTask({...accountInput,experiment:'answer',observation:'该放哪张图？'})).direction).toBe('teach');
});
