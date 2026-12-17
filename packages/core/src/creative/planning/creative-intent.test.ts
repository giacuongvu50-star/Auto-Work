import {expect,it} from 'vitest';
import {readCreativeIntent} from './creative-intent';
import {creativeIntentContext} from '../../prompts/creativeIntent';
const row=(body:string,createdAt:number,taskId='t',profileId='p')=>({body,createdAt,taskId,profileId,tags:['task-creative-intent']}) as any;
it('按工作空间及任务取最新想法，清空后不恢复旧内容',()=>{
 const assets=[row('旧想法',1),row('新想法',2),row('另一条任务',3,'t2'),row('另一空间',4,'t','other')];
 expect(readCreativeIntent(assets,'p','t')).toBe('新想法');expect(creativeIntentContext(assets,'p','t')).toContain('新想法');expect(creativeIntentContext(assets,'p','t')).not.toContain('另一');
 expect(creativeIntentContext([...assets,row('',5)],'p','t')).toBe('');
});
