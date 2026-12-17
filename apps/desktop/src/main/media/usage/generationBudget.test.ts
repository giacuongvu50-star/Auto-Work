import { beforeEach, expect, it, vi } from 'vitest';
const data=vi.hoisted(()=>new Map<string,string>());
vi.mock('../../storage',()=>({getSetting:(k:string)=>data.get(k)??null,setSetting:(k:string,v:string)=>data.set(k,v)}));
const quota=vi.hoisted(()=>vi.fn());vi.mock('./dailyQuota',()=>({loadDailyQuota:quota}));
import {getGenerationBudget,loadGenerationLimits,reserveGeneration} from './generationBudget';
beforeEach(()=>{data.clear();quota.mockReset();});
it('管理员调额后不重置累计数，旧本地修改值不能覆盖套餐',()=>{
 const limits={image:2,repair:1,video:1};
 reserveGeneration('p','t','image',limits);reserveGeneration('p','t','repair',limits);
 expect(()=>reserveGeneration('p','t','image',limits)).toThrow('套餐上限');
 const k=[...data.keys()][0],old=JSON.parse(data.get(k)!);old.limits.image=1000;data.set(k,JSON.stringify(old));
 expect(getGenerationBudget('p','t',limits)).toEqual({limits,used:{image:2,repair:1,video:0}});
 expect(()=>reserveGeneration('p','t','image',limits)).toThrow('上限');
 reserveGeneration('p','t','image',{...limits,image:3});
 expect(getGenerationBudget('p','t').used.image).toBe(3);
 expect(getGenerationBudget('other','t').used.image).toBe(0);
});
it('零修复额度拒绝且不误增绘图次数',()=>{
 expect(()=>reserveGeneration('p','t','repair',{image:4,repair:0,video:0})).toThrow('上限');
 expect(getGenerationBudget('p','t').used.image).toBe(0);
});
it('只加载图片任务限制，视频不再读取旧启动上限',async()=>{
 quota.mockImplementation(async(s:any)=>({dailyQuota:({taskImageRequestLimit:25,taskImageRepairLimit:8,taskVideoStartLimit:5} as any)[s.field]}));
 expect(await loadGenerationLimits()).toEqual({image:25,repair:8,video:0});
});
it('坏记录不能通过迁移清零',()=>{
 reserveGeneration('p','t','image');data.set([...data.keys()][0],'broken');
 expect(()=>reserveGeneration('p','t','image')).toThrow('记录无法读取');
});

it('视频旧启动计数不再阻止生成，也不增加启动次数',()=>{for(let i=0;i<40;i++)reserveGeneration('p','t','video',{image:18,repair:9,video:3});expect(data.size).toBe(0);});
