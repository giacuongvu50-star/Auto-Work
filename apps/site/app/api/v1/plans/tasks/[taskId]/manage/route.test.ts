import { beforeEach,expect,it,vi } from 'vitest';
import { planTaskRevision } from '@gravity/core';
const m=vi.hoisted(()=>({profile:'p',authenticated:true,rows:[] as any[][],insert:vi.fn(),remove:vi.fn()}));
vi.mock('@/lib/api/requireAuth',()=>({requireAuth:async()=>m.authenticated?{user:{id:'u'}}:{response:new Response(null,{status:401})}}));
vi.mock('@/lib/db/activeProfile',()=>({activeProfileId:async()=>m.profile}));
vi.mock('@/lib/db/workspaceContext',()=>({withRequestTenant:async(_r:any,_u:any,fn:any)=>{
 const tx={select:()=>({from:()=>({where:()=>({limit:()=>{const rows=m.rows.shift()??[];return Object.assign(Promise.resolve(rows),{for:async()=>rows});}})})}),insert:()=>({values:async(value:any)=>m.insert(value)}),delete:()=>({where:async()=>m.remove()})};return fn({transaction:(fn:any)=>fn(tx)});
}}));
import { POST } from './route';
const task={id:'t',profileId:'p',planId:'plan',date:'2026-10-26',channel:'xiaohongshu',format:'note',topic:'旧主题',goal:'获客',status:'review',contentId:'old-content'} as const;
const input={taskId:'t',profileId:'p',expectedRevision:planTaskRevision(task)};
const invoke=(body:unknown)=>POST(new Request('http://localhost/api/v1/plans/tasks/t/manage',{method:'POST',body:JSON.stringify(body)}),{params:Promise.resolve({taskId:'t'})});
beforeEach(()=>{vi.clearAllMocks();m.profile='p';m.authenticated=true;m.rows=[[task],[]];});
it('未登录、跨工作空间、路由编号不一致时不写入',async()=>{
 m.authenticated=false;expect((await invoke(input)).status).toBe(401);m.authenticated=true;m.profile='other';expect((await invoke(input)).status).toBe(409);m.profile='p';expect((await invoke({...input,taskId:'other'})).status).toBe(400);expect(m.remove).not.toHaveBeenCalled();
});
it('不存在或陈旧版本不删除',async()=>{
 m.rows=[[]];expect((await invoke(input)).status).toBe(404);m.rows=[[task],[]];expect((await invoke({...input,expectedRevision:'old'})).status).toBe(409);expect(m.remove).not.toHaveBeenCalled();
});
it('发布流程尚未结束时拒绝删除',async()=>{
 m.rows=[[task],[{id:'job'}]];expect((await invoke(input)).status).toBe(409);expect(m.remove).not.toHaveBeenCalled();
});
it('单条删除不创建新任务',async()=>{expect((await invoke(input)).status).toBe(200);expect(m.remove).toHaveBeenCalledOnce();expect(m.insert).not.toHaveBeenCalled();});
it('确认换题生成新编号，保留排期且不复制旧内容关联',async()=>{
 const res=await invoke({...input,replacement:{id:'new',topic:'新主题',angle:'新角度',goal:'新目标'}});expect(res.status).toBe(200);expect(await res.json()).toEqual({taskId:'new'});expect(m.insert).toHaveBeenCalledWith(expect.objectContaining({id:'new',date:task.date,status:'todo'}));expect(m.insert.mock.calls[0][0]).not.toHaveProperty('contentId');expect(m.remove).toHaveBeenCalledOnce();
});
it('新任务写入失败时不会继续删除原任务',async()=>{
 m.insert.mockRejectedValueOnce(Error('写入失败'));expect((await invoke({...input,replacement:{id:'new',topic:'新主题',angle:'新角度',goal:'新目标'}})).status).toBe(409);expect(m.remove).not.toHaveBeenCalled();
});
