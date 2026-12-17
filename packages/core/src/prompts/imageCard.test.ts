import { expect,it } from 'vitest';
import { fallbackImageCard,validateImageCard } from './imageCard';
import type { PlanTask } from '../types';
const task={topic:'做一个小程序多少钱',angle:'功能范围影响预算'} as PlanTask;
it('英文卡片或空观点不能作为中文成品输出',()=>{
 expect(()=>validateImageCard({heading:'Basic requirements',takeaway:'Features affect the cost',points:['Login and payments']})).toThrow();
 expect(()=>validateImageCard({heading:task.topic,takeaway:'',points:['功能范围']})).toThrow();
});
it('每个字段需要中文说明，不能把英文要点混入中文标题下',()=>{
 expect(()=>validateImageCard({heading:task.topic,takeaway:'需求范围影响工作量',points:['Basic requirements']})).toThrow();
});
it('模板取用任务正文的明确事实，不捏造报价',()=>{
 const copy=fallbackImageCard(task,'功能范围、支付接口和维护范围影响工作量。上线前需要确认登录与订单流程。');
 expect(copy.heading).toBe(task.topic);expect(copy.points.join('')).toContain('支付接口');expect(JSON.stringify(copy)).not.toMatch(/\d+元/);expect(validateImageCard(copy)).toEqual(copy);
});
it('总览支持超过三项且保留显式排版意图',()=>{
 const card={heading:'上线前检查',takeaway:'逐项检查并记录',points:['备份','环境变量','关键路径','回滚','监控'],showPoints:true};
 expect(validateImageCard(card)).toEqual(card);
});
