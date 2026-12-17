import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({profile:'p',authenticated:true,insert:vi.fn(),where:vi.fn(),rows:[] as any[],set:vi.fn(),returning:vi.fn()}));
vi.mock('@/lib/api/requireAuth',()=>({requireAuth:async()=>m.authenticated?{user:{id:'u'}}:{response:new Response(null,{status:401})}}));
vi.mock('@/lib/db/activeProfile',()=>({activeProfileId:async()=>m.profile}));
vi.mock('@/lib/db/workspaceContext',()=>({withRequestTenant:async(_r:any,_u:any,fn:any)=>fn({select:()=>({from:()=>({where:m.where})}),insert:()=>({values:async(value:any)=>m.insert(value)}),update:()=>({set:(v:any)=>{m.set(v);return {where:()=>({returning:m.returning})}}})})}));
import {POST,GET,PATCH} from './route';
const input={profileId:'p',topic:'办公室小剧场',goal:'只写脚本',channel:'xiaohongshu',format:'video_script'};
const invoke=(body:unknown)=>POST(new Request('http://localhost/api/v1/creations',{method:'POST',body:JSON.stringify(body)}));
beforeEach(()=>{vi.clearAllMocks();m.profile='p';m.authenticated=true;m.rows=[];m.where.mockImplementation(()=>Object.assign(Promise.resolve(m.rows),{limit:async()=>m.rows}));m.returning.mockResolvedValue([]);});
it('creates a work without inserting a strategy, plan or date',async()=>{
 const res=await invoke(input);expect(res.status).toBe(200);const {task}=await res.json();expect(task).toMatchObject({planId:'creation:p',profileId:'p',date:'',status:'todo'});expect(m.insert).toHaveBeenCalledOnce();
});
it('rejects stale profile and unsupported creation formats',async()=>{
 expect((await invoke({...input,profileId:'other'})).status).toBe(409);expect((await invoke({...input,format:'bad'})).status).toBe(400);expect(m.insert).not.toHaveBeenCalled();
});
it('requires authentication for reading and writing',async()=>{
 m.authenticated=false;expect((await invoke(input)).status).toBe(401);expect((await GET(new Request('http://localhost/api/v1/creations'))).status).toBe(401);expect(m.insert).not.toHaveBeenCalled();expect(m.where).not.toHaveBeenCalled();
});

const rename=(extra:Record<string,unknown>={})=>PATCH(new Request('http://localhost/api/v1/creations',{method:'PATCH',body:JSON.stringify({profileId:'p',id:'c',title:'钳多多小剧场',...extra})}));
it('renames only the title and preserves manually named works during automatic naming',async()=>{
 m.rows=[{id:'c',topic:'未命名视频',status:'todo'}];m.returning.mockResolvedValue([{...m.rows[0],topic:'钳多多小剧场'}]);
 expect((await rename()).status).toBe(200);expect(m.set).toHaveBeenCalledWith({topic:'钳多多小剧场'});
 m.set.mockClear();m.rows=[{id:'c',topic:'用户自定名称',status:'todo'}];
 const res=await rename({onlyIfUntitled:true});expect((await res.json()).task.topic).toBe('用户自定名称');expect(m.set).not.toHaveBeenCalled();
});
it('rejects missing works, stale workspace, blank names and active generation',async()=>{
 expect((await rename()).status).toBe(404);expect((await rename({profileId:'other'})).status).toBe(409);
 expect((await rename({title:'  '})).status).toBe(400);m.rows=[{id:'c',topic:'未命名图片',status:'generating'}];
 expect((await rename()).status).toBe(409);expect(m.set).not.toHaveBeenCalled();
});
