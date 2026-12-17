import {beforeEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({handlers:new Map<string,Function>(),profile:'p',workspace:{id:'p',kind:'personal',name:'自己的账号'} as any,assets:[] as any[],task:{} as any,guide:undefined as any,complete:vi.fn(),save:vi.fn()}));
vi.mock('../../ipcSecurity',()=>({secureHandle:(n:string,f:Function)=>h.handlers.set(n,f)}));
vi.mock('../../repo',()=>({getActiveProfileId:()=>h.profile,getActiveProfile:async()=>h.workspace,getPlanTask:async()=>({...h.task}),listAssets:async()=>[...h.assets],addAsset:async(a:any)=>{h.assets.push(a);}}));
vi.mock('../../sessionWork',()=>({assertSessionWork:vi.fn(),runSessionWork:(f:Function)=>f()}));
vi.mock('../../agent/draftTaskGuard',()=>({draftTaskError:async()=>null}));
vi.mock('../../llmProvider',()=>({currentProvider:()=>({}),hasRealProvider:()=>true}));
vi.mock('@gravity/core',async original=>({...await original<any>(),continueCreativeConversation:h.complete}));
import {registerCreativeConversationIpc} from './creativeConversation';
const call=(name:string,...args:unknown[])=>h.handlers.get('creative:'+name)!(null,...args);
const proposal={purpose:'account',platform:'xiaohongshu',background:'学做饭',audience:'',goal:'分享学习过程',resources:'手机',presence:'hands',direction:'record',effect:'steps',preferences:''};
const reply={message:'我们先做一顿饭的过程。',question:'你更想记录成功还是失败？',suggestions:['失败也记录'],ideas:[],understanding:'记录学做饭',uncertain:['声音暂定不用配音'],proposal};
beforeEach(()=>{vi.clearAllMocks();h.profile='p';h.workspace={id:'p',kind:'personal',name:'自己的账号'};h.assets=[];h.guide=undefined;h.task={id:'t',channel:'xiaohongshu',topic:'做饭',format:'video_script'};h.complete.mockResolvedValue(reply);h.save.mockImplementation(async(_t,_k,g)=>{h.guide=g;return g;});registerCreativeConversationIpc(()=>h.guide,h.save);});
it('读取不调用模型，对话按任务持久化；确认前不写简报',async()=>{const initial=await call('conversation','t','video');expect(initial.id).toBe('new');expect(h.complete).not.toHaveBeenCalled();const next=await call('conversationTurn','t','video','new','request1','我还没想好');expect(next.messages.at(-2).text).toBe('我还没想好');expect(h.save).not.toHaveBeenCalled();expect((await call('conversation','t','video')).id).toBe(next.id);await call('confirmConversation','t','video',next.id);expect(h.save).toHaveBeenCalledWith('t','video',proposal,undefined);expect((await call('conversation','t','video')).confirmed).toBe(true);});
it('重复请求重用结果，旧版本和跨媒体拒绝',async()=>{const next=await call('conversationTurn','t','video','new','same','没有想好');expect((await call('conversationTurn','t','video','new','same','没有想好')).id).toBe(next.id);expect(h.complete).toHaveBeenCalledTimes(1);await expect(call('conversationTurn','t','video','new','newid','想到了')).rejects.toThrow('已更新');await expect(call('conversation','t','image')).rejects.toThrow('请选择');});
it('模型失败不持久化半轮对话；可以原请求重试',async()=>{h.complete.mockRejectedValueOnce(Error('网络失败'));await expect(call('conversationTurn','t','video','new','retry','想做记录')).rejects.toThrow('网络失败');expect(h.assets).toHaveLength(0);await call('conversationTurn','t','video','new','retry','想做记录');expect(h.assets).toHaveLength(1);});
it('处理中切换工作空间或修改方向不写回',async()=>{h.complete.mockImplementationOnce(async()=>{h.profile='other';return reply;});await expect(call('conversationTurn','t','video','new','a','想做记录')).rejects.toThrow('切换');expect(h.assets).toHaveLength(0);h.profile='p';h.complete.mockImplementationOnce(async()=>{h.guide=proposal;return reply;});await expect(call('conversationTurn','t','video','new','b','想做记录')).rejects.toThrow('改变');expect(h.assets).toHaveLength(0);});
it('后续轮次带上最新澄清和理解，确认必须对应当前版本',async()=>{const next=await call('conversationTurn','t','video','new','one','这是计划书案例');await call('conversationTurn','t','video',next.id,'two','不露脸，也不要配音');const context=h.complete.mock.calls[1][1];expect(context.messages.at(-1).text).toBe('不露脸，也不要配音');expect(context.messages.some((m:any)=>m.text==='这是计划书案例')).toBe(true);await expect(call('confirmConversation','t','video',next.id)).rejects.toThrow('当前');});
it('把任务目标和累计轮次交给模型，避免重复询问',async()=>{h.task.goal='展示真实功能';h.task.angle='先看成品';const next=await call('conversationTurn','t','video','new','first','简洁一点');await call('conversationTurn','t','video',next.id,'second','用PPT');expect(h.complete.mock.calls[1][1]).toMatchObject({goal:'展示真实功能',angle:'先看成品',userTurns:2});});

it('创作对话收到真实产品背景，旧起号简报不会遮住当前推广对象',async()=>{
 h.workspace={id:'p',kind:'product',name:'钳多多 GoldClaw',problem:'帮助整理文件',targetUsers:'大学生',notes:'产品资料，不是实测'};h.guide=proposal;
 await call('conversationTurn','t','video','new','promotion','这次要推广钳多多');
 expect(h.complete.mock.calls[0][1]).toMatchObject({workspace:{kind:'product',name:'钳多多 GoldClaw',problem:'帮助整理文件'},saved:{purpose:'account'}});
});
it('制作对话读取当前任务的原始想法，并在等待时防止过期结果覆盖新要求',async()=>{
 h.assets.push({id:'intent',profileId:'p',taskId:'t',kind:'real',type:'text',tags:['task-creative-intent'],body:'自拍与主观视角混合，按下方版本',createdAt:1});
 await call('conversationTurn','t','video','new','intent-turn','自然一点');
 expect(h.complete).toHaveBeenLastCalledWith(expect.anything(),expect.objectContaining({intent:'自拍与主观视角混合，按下方版本'}));
 const current=await call('conversation','t','video');
 h.complete.mockImplementationOnce(async()=>{h.assets.push({profileId:'p',taskId:'t',tags:['task-creative-intent'],body:'改用主观视角',createdAt:2});return reply;});
 await expect(call('conversationTurn','t','video',current.id,'intent-race','再慢一点')).rejects.toThrow('创作想法已更新');
});
