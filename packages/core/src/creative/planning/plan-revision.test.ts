import { expect, it } from 'vitest';
import { assertPlanTaskRevisable, parsePlanRevisions, planTaskRevision } from './plan-revision';
const task = {id:'t',date:'2026-10-22',channel:'zhihu' as const,format:'answer' as const,topic:'原选题',angle:'原角度',goal:'目标',status:'todo' as const};
it('保留可编辑字段并验证日期、范围和唯一任务', () => {
 const change={taskId:'t',expectedRevision:planTaskRevision(task),changes:{topic:'新选题'}};
 expect(parsePlanRevisions([change])).toEqual([change]);
 for (const changes of [{status:'published'},{channel:'douyin'},{date:'2026-02-30'},{topic:''}]) expect(()=>parsePlanRevisions([{...change,changes}])).toThrow();
 expect(()=>parsePlanRevisions([change,change])).toThrow();
 expect(()=>assertPlanTaskRevisable(task,change,false)).not.toThrow();
 expect(()=>assertPlanTaskRevisable({...task,topic:'已改'},change,false)).toThrow('已变更');
 expect(()=>assertPlanTaskRevisable(task,change,true)).toThrow('发布流程');
});
