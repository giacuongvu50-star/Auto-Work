import {expect,it} from 'vitest';
import {videoIdeaSuggestions,videoIdeaPlaceholder} from './videoIdeaSuggestions';
it('报价任务的建议与示例跟随主题、角度和目标，不混入人物自拍',()=>{
 const task={topic:'小程序报价为什么差10倍',angle:'拆成本结构',goal:'让客户理解需求与成本'};
 const ideas=videoIdeaSuggestions(task);
 expect(ideas.map(i=>i.title)).toEqual(['拆解报价组成','对比不同需求','整理报价前的确认项']);
 for(const idea of ideas){expect(idea.intent).toContain(task.topic);expect(idea.intent).toContain(task.angle);expect(idea.intent).toContain(task.goal);expect(idea.intent).not.toMatch(/女孩|自拍|窗边/);}
 expect(videoIdeaPlaceholder(task)).toContain(task.topic);
});
it('人物任务只建议画面方向，不擅自指定人物年龄和性别',()=>{
 const task={topic:'人物自拍的真实感',angle:'自然皮肤纹理',goal:'记录'};
 const ideas=videoIdeaSuggestions(task);
 expect(ideas[0].title).toBe('自然生活感');expect(ideas[0].intent).toContain(task.angle);
 expect(JSON.stringify(ideas)).not.toMatch(/成年女孩|25岁|小程序|报价/);
});
it('已保存的用户想法提供明确的沿用入口，保持原文',()=>{
 const intent='不要口播，只用我的录屏说明操作';
 expect(videoIdeaSuggestions({topic:'预约功能怎么做',goal:'演示'},intent)[0]).toEqual({id:'saved',title:'沿用已保存的想法',summary:intent,intent});
});
it('未知主题不猜任务，普通主题只围绕原任务提供方向',()=>{
 expect(videoIdeaSuggestions({topic:'',goal:''})).toEqual([]);
 expect(videoIdeaPlaceholder({topic:'',goal:''})).not.toContain('例如');
 expect(videoIdeaSuggestions({topic:'周末的陶杯',goal:'记录'}).every(i=>i.intent.includes('周末的陶杯'))).toBe(true);
});
