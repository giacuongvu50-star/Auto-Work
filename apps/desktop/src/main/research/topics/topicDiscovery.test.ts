import {beforeEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({handlers:new Map<string,Function>(),profile:null as any,strategy:null as any,bundle:null as any,assets:[] as any[],session:'a',discuss:vi.fn(),suggest:vi.fn(),fetch:vi.fn(),search:vi.fn(),key:'key'}));
vi.mock('../../repo',()=>({getActiveProfile:async()=>h.profile,getActiveProfileId:()=>h.profile?.id,getLatestStrategy:async()=>h.strategy,getActivePlanBundle:async()=>h.bundle,listAssets:async()=>h.assets,listMediaAccounts:async()=>[],getPlanTask:async(id:string)=>h.bundle?.tasks.find((t:any)=>t.id===id),addAsset:async(a:any)=>{if(!h.assets.some(b=>b.id===a.id))h.assets.push(a);},saveSinglePlannedTask:async(p:any,t:any)=>{h.bundle={plan:p,tasks:[...(h.bundle?.tasks??[]),t]};}}));
vi.mock('../../chat/memory/chatMemory',()=>({chatMemoryContext:()=>h.session}));vi.mock('../../sessionWork',()=>({assertSessionWork:vi.fn(),runSessionWork:(work:()=>unknown)=>work()}));
vi.mock('../../ipcSecurity',()=>({secureHandle:(n:string,f:Function)=>h.handlers.set(n,f)}));vi.mock('../../events',()=>({emitToRenderer:vi.fn()}));
vi.mock('../../llmProvider',()=>({hasRealProvider:()=>true,currentProvider:()=>({})}));vi.mock('../../secrets',()=>({getMiniMaxKey:()=>h.key}));
vi.mock('@gravity/core',async original=>({...await original<any>(),discussTopics:h.discuss,suggestTopics:h.suggest,fetchCreativeHotlist:h.fetch,searchCreativeReferences:h.search}));
const hs=vi.hoisted(()=>({read:vi.fn()}));vi.mock('../../collection/hotSignalReader',()=>({readHotSignalsViaExtension:hs.read}));
import {registerTopicDiscoveryIpc} from './topicDiscovery';
import {parseCreativeGuidance} from '@gravity/core';
const call=(name:string,...args:any[])=>h.handlers.get('topics:'+name)!(null,...args);
const direction={summary:'围绕计划书和路演找机会',platform:'xiaohongshu',audience:'大学生创业者',resources:'已有截图',keywords:['创业计划书','路演','PPT']};
beforeEach(()=>{vi.clearAllMocks();hs.read.mockRejectedValue(Error('未连接插件'));h.session='a';h.profile={id:'p',kind:'personal',name:'自己的账号',background:'大学生',updatedAt:1};h.strategy={id:'s',profileId:'p',confirmedAt:1,trackName:'创业记录'};h.bundle=null;h.assets=[{id:'own',profileId:'p',type:'image',filePath:'/assets/one.png',title:'自己的图',tags:[],createdAt:1}];h.key='key';h.discuss.mockResolvedValue({message:'这次围绕计划书找选题，可以吗？',direction});h.fetch.mockResolvedValue({id:'hot',source:'xiaohongshu-topics',platform:'xiaohongshu',sourceName:'公开话题榜',sourceUrl:'https://example.com',fetchedAt:Date.now(),expiresAt:Date.now()+7200000,items:[{id:'hot1',title:'创业',rank:6,url:'https://example.com/topic',kind:'topic',metrics:{}}]});h.search.mockResolvedValue([{title:'普通公开线索',url:'https://example.com/work',snippet:'计划书'}]);registerTopicDiscoveryIpc();});
async function proposed(){return call('turn','p','new','request1','沿用当前方向');}
it('打开仅读取资料，聊天提炼方向不会自动查榜或创建任务',async()=>{expect((await call('state','p')).id).toBe('new');expect(h.discuss).not.toHaveBeenCalled();const s=await proposed();expect(s.direction).toEqual(direction);expect(h.discuss.mock.calls[0][1].strategy.trackName).toBe('创业记录');expect(h.fetch).not.toHaveBeenCalled();expect(h.bundle).toBeNull();});
it('确认后只读热点，不调用模型生成选题',async()=>{const s=await proposed();const result=await call('confirm','p',s.id);expect(h.suggest).not.toHaveBeenCalled();expect(result.suggestions).toBeUndefined();expect(result.snapshot.items).toHaveLength(1);expect(result.sources).toBeUndefined();expect(h.bundle).toBeNull();expect(await call('confirm','p',result.id)).toEqual(result);expect(h.fetch).toHaveBeenCalledTimes(1);});
it('已保存热点过期后再次确认会重新获取，不把旧榜单当当前热点',async()=>{
 const p=await proposed();const r=await call('confirm','p',p.id);expect(h.fetch).toHaveBeenCalledTimes(1);
 const saved=h.assets.filter(a=>a.tags?.includes('topic-discovery')).sort((a,b)=>b.createdAt-a.createdAt)[0];
 const body=JSON.parse(saved.body);body.snapshot={...body.snapshot,expiresAt:Date.now()-1};saved.body=JSON.stringify(body);
 await call('confirm','p',r.id);expect(h.fetch).toHaveBeenCalledTimes(2);
});
it('修改方向使旧结果失效，旧确认和旧建议不能创建任务',async()=>{const s=await proposed(),r=await call('confirm','p',s.id);const changed=await call('turn','p',r.id,'change','改成职场');expect(changed.suggestions).toBeUndefined();await expect(call('createTask','p',r.id,'topic_1')).rejects.toThrow('当前建议');expect(h.bundle).toBeNull();});
it('从热点直接创建一条任务，证据和方向一起保存，重试不重复',async()=>{const p=await proposed(),r=await call('confirm','p',p.id);const task=await call('createHotspotTask','p',r.id,'hot1');await call('createHotspotTask','p',r.id,'hot1');expect(h.bundle.tasks).toHaveLength(1);expect(task.kind).toBe('image');expect(h.bundle.tasks[0].topic).toBe('创业');const evidence=h.assets.find(a=>a.taskId===task.taskId&&a.tags.includes('topic-discovery-evidence'));expect(JSON.parse(evidence.body).snapshot.items[0].id).toBe('hot1');const guide=JSON.parse(h.assets.find(a=>a.taskId===task.taskId&&a.tags.includes('creative-guidance')).body);expect(parseCreativeGuidance(guide).purpose).toBe('account');});
it('产品空间也能创建任务，不会创建起号身份或改写已有排期',async()=>{h.profile={...h.profile,kind:'product',problem:'帮助做路演'};h.bundle={plan:{id:'plan',profileId:'p',strategyId:'s'},tasks:[{id:'existing',planId:'plan'}]};const p=await proposed(),r=await call('confirm','p',p.id);const task=await call('createHotspotTask','p',r.id,'hot1');expect(h.bundle.tasks.map((t:any)=>t.id)).toEqual(['existing',task.taskId]);expect(parseCreativeGuidance(JSON.parse(h.assets.find(a=>a.tags.includes('creative-guidance')).body)).purpose).toBe('product');});
it('榜单不可用时明确显示没有热点，不补造热度',async()=>{h.fetch.mockRejectedValue(Error('不可用'));const p=await proposed(),r=await call('confirm','p',p.id);expect(r.snapshot).toBeUndefined();expect(r.suggestions).toBeUndefined();expect(r.notices.join('')).toContain('没有可用的热点');});
it('插件失败且公开榜过期时，同时保留插件失败原因和过期提示',async()=>{h.fetch.mockResolvedValue({id:'',source:'xiaohongshu-topics',platform:'xiaohongshu',sourceName:'公开话题榜',sourceUrl:'https://example.com',fetchedAt:Date.now(),expiresAt:Date.now()-1,window:'',query:'',items:[]});const p=await proposed(),r=await call('confirm','p',p.id);expect(r.snapshot).toBeUndefined();expect(r.notices.join('')).toContain('插件热点不可用');expect(r.notices.join('')).toContain('公开榜已过期');});
it('插件可用时优先读登录态创作中心，标注来源且不生成建议',async()=>{hs.read.mockResolvedValue({protocolVersion:'hot-signal-v1',requestId:'r',platform:'xiaohongshu',sourcePage:'https://creator.xiaohongshu.com/new/inspiration',sourceName:'小红书创作中心 · 热点/灵感',adapterVersion:'xhs-creator-hot-1',capturedAt:Date.now(),loginState:'logged-in',items:[{id:'creator1',title:'创作中心热点',url:'https://www.xiaohongshu.com/search_result?keyword=创业计划书',rank:1,heatText:'10万',relatedWorks:[{url:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12',likes:800},{url:'https://www.xiaohongshu.com/explore/bcdef1234567890abcdef1234',likes:600},{url:'https://www.xiaohongshu.com/explore/cdef1234567890abcdef12345',likes:1000}]}]});const p=await proposed(),r=await call('confirm','p',p.id);expect(hs.read).toHaveBeenCalledWith('xiaohongshu',undefined,undefined);expect(h.fetch).not.toHaveBeenCalled();expect(r.snapshot.sourceKind).toBe('creator');expect(r.suggestions).toBeUndefined();expect(h.suggest).not.toHaveBeenCalled();expect(r.notices.join('')).toContain('登录态创作中心');});

it('确认后按方向搜索相关作品，结果进入 relatedHot 和选题分析',async()=>{
 const general={id:'hot',source:'xiaohongshu-topics',platform:'xiaohongshu',sourceName:'公开话题榜',sourceUrl:'https://example.com',fetchedAt:Date.now(),expiresAt:Date.now()+7200000,items:[{id:'hot1',title:'创业',rank:6,url:'https://example.com/topic',kind:'topic',metrics:{}}]};
 const searched={id:'search',source:'xiaohongshu-topics',platform:'xiaohongshu',sourceName:'小红书搜索 · 创业计划书 路演 PPT',sourceUrl:'https://www.xiaohongshu.com/search_result?keyword=x',fetchedAt:Date.now(),expiresAt:Date.now()+7200000,query:'创业计划书 路演 PPT',items:[{id:'work1',title:'真实路演翻车复盘',rank:1,url:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12',kind:'note',coverUrl:'https://img.example.com/a.jpg',metrics:{likes:20}}]};
 hs.read.mockResolvedValueOnce(general).mockResolvedValueOnce(searched);
 const p=await proposed(),r=await call('confirm','p',p.id);
 expect(hs.read).toHaveBeenCalledTimes(2);
 expect(hs.read.mock.calls[1][3]).toContain('创业计划书 路演 PPT');
 expect(r.relatedHot.items[0]).toMatchObject({id:'work1',coverUrl:'https://img.example.com/a.jpg',kind:'note'});
 expect(r.suggestions).toBeUndefined();
 expect(h.suggest).not.toHaveBeenCalled();
});
it('临时查看另一平台只读取热点与相关作品，不改变方向或保存选题',async()=>{
 const p=await proposed();
 const hot={protocolVersion:'hot-signal-v1',requestId:'d-hot',platform:'douyin',sourcePage:'https://douhot.douyin.com/square/hotspot',sourceName:'抖音热点宝',adapterVersion:'douyin-douhot-4',capturedAt:Date.now(),loginState:'logged-in',items:[{id:'d-hot-1',title:'抖音软件上线热点',url:'https://www.douyin.com/hot/1',rank:1,kind:'topic',heatText:'12.3万'}]};
 const searched={protocolVersion:'hot-signal-v1',requestId:'d-search',platform:'douyin',sourcePage:'https://www.douyin.com/search/x',sourceName:'抖音搜索 · 创业计划书 路演 PPT',adapterVersion:'douyin-search-1',capturedAt:Date.now(),loginState:'unknown',items:[{id:'d-work-1',title:'抖音路演复盘',url:'https://www.douyin.com/video/1234567890123456789',rank:1,kind:'video',heatText:'30 赞'}]};
 hs.read.mockResolvedValueOnce(hot).mockResolvedValueOnce(searched);
 const before=h.assets.length;
 const result=await call('platform-hot','p',p.id,'douyin');
 expect(result.platform).toBe('douyin');
 expect(result.snapshot.platform).toBe('douyin');
 expect(result.relatedHot.items[0]).toMatchObject({id:'d-work-1',kind:'video'});
 expect(hs.read.mock.calls[0][0]).toBe('douyin');
 expect(hs.read.mock.calls[1][3]).toContain('创业计划书 路演 PPT');
 expect(h.assets.length).toBe(before);
 expect((await call('state','p')).id).toBe(p.id);
 expect((await call('state','p')).relatedHot).toBeUndefined();
});
it('请求中切换空间不保存结果或继续搜索',async()=>{const p=await proposed();h.fetch.mockImplementation(async()=>{h.session='b';throw Error('网络错误');});await expect(call('confirm','p',p.id)).rejects.toThrow('工作空间已切换');expect(h.suggest).not.toHaveBeenCalled();});
it('赛道或档案更新后旧对话不能继续确认',async()=>{const p=await proposed();h.profile.updatedAt++;expect((await call('state','p')).id).toBe('new');await expect(call('confirm','p',p.id)).rejects.toThrow('先通过对话');});
it('发送重试幂等，未确认方向不能查榜',async()=>{const p=await proposed();expect(await call('turn','p','new','request1','沿用当前方向')).toEqual(p);expect(h.discuss).toHaveBeenCalledTimes(1);h.discuss.mockResolvedValue({message:'准备发在哪个平台？'});const q=await call('turn','p',p.id,'request2','还没决定');await expect(call('confirm','p',q.id)).rejects.toThrow('确认搜索方向');expect(h.fetch).not.toHaveBeenCalled();});

it('不会把其他工作空间的素材带入选题提示',async()=>{
 h.assets.push({id:'foreign',profileId:'other',type:'image',filePath:'/assets/foreign.png',title:'别人的素材',tags:[],createdAt:2});
 await proposed();expect(h.discuss.mock.calls[0][1].materials.map((m:any)=>m.id)).toEqual(['own']);
});
