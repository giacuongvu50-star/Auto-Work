import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({bundle:null as any,save:vi.fn(),reviews:[] as any[]}));
vi.mock('../../repo',()=>({getActiveProfile:async()=>({id:'p'}),getActivePlanBundle:async()=>m.bundle,savePlan:m.save,listWeeklyReviews:async()=>m.reviews}));
import {nextPlanWeekStart,saveWeeklyPlan,weeklyPlanEvidence} from './weeklyPlan';
const plan={id:'new',profileId:'p',strategyId:'s',startDate:'2026-11-11',days:7,createdAt:1};
const task={id:'newtask',profileId:'p',planId:'new',date:'2026-11-11',status:'todo',topic:'新任务'} as any;
beforeEach(()=>{m.bundle=null;m.reviews=[];m.save.mockReset();});
it('首次只保存七天安排',async()=>{await saveWeeklyPlan(plan,[task]);expect(m.save).toHaveBeenCalledWith(plan,[task]);});
it('追加到原计划，原草稿、生成任务和发布记录完全不写回',async()=>{
 m.bundle={plan:{...plan,id:'old',days:30},tasks:[{...task,id:'draft',status:'review',date:'2026-11-10',contentId:'content'}]};
 await saveWeeklyPlan(plan,[task]);expect(m.save).toHaveBeenCalledWith(m.bundle.plan,[{...task,planId:'old'}]);expect(m.bundle.tasks[0].contentId).toBe('content');
});
it('生成期间同日已有新安排时拒绝保存，不挤掉原任务',async()=>{m.bundle={plan,tasks:[task]};await expect(saveWeeklyPlan(plan,[task])).rejects.toThrow('已有安排');expect(m.save).not.toHaveBeenCalled();});
it('下一批接续现有日期，跳过已跳过任务，跨月正确',()=>{expect(nextPlanWeekStart('2026-11-29',[{...task,date:'2026-11-30'},{...task,date:'2026-12-20',status:'skipped'}])).toBe('2026-12-01');});
it('只读取当前空间周报，按新到旧限制三份',async()=>{m.reviews=[{profileId:'other',createdAt:9},...[1,2,3,4].map(createdAt=>({profileId:'p',createdAt}))];expect((await weeklyPlanEvidence('p')).map(r=>r.createdAt)).toEqual([4,3,2]);});

it('同日重复与超过七天的整批任务不保存',async()=>{
 await expect(saveWeeklyPlan(plan,[task,{...task,id:'two'}])).rejects.toThrow('每天最多');
 await expect(saveWeeklyPlan(plan,[task,{...task,id:'two',date:'2026-11-18'}])).rejects.toThrow('7天');
 expect(m.save).not.toHaveBeenCalled();
});
it('取消后不保存新任务',async()=>{const c=new AbortController();c.abort();await expect(saveWeeklyPlan(plan,[task],c.signal)).rejects.toThrow();expect(m.save).not.toHaveBeenCalled();});
