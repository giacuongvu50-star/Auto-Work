import {beforeEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({handlers:new Map<string,Function>(),profile:'p',assets:[] as any[],guide:{} as any,search:vi.fn(),publicSearch:vi.fn(),searchKey:vi.fn(),broaden:vi.fn(),rank:vi.fn(),read:vi.fn(),resolve:vi.fn(),fetch:vi.fn()}));
vi.mock('electron',()=>({app:{getPath:()=>'/tmp'}}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:async(_root:string,path:string)=>path}));
vi.mock('../../ipcSecurity',()=>({secureHandle:(n:string,f:Function)=>h.handlers.set(n,f)}));
vi.mock('../../repo',()=>({getActiveProfileId:()=>h.profile,getPlanTask:async()=>({id:'t',channel:'xiaohongshu',topic:'收纳',format:'video_script'}),listAssets:async()=>h.assets,addAsset:async(a:any)=>{h.assets.push(a);}}));
vi.mock('../../sessionWork',()=>({assertSessionWork:vi.fn(),runSessionWork:(fn:Function)=>fn()}));
vi.mock('../../agent/draftTaskGuard',()=>({draftTaskError:async()=>null}));
vi.mock('../../media/providers/minimaxAccess',()=>({getMiniMaxAccess:h.searchKey}));
vi.mock('../../llmProvider',()=>({currentProvider:()=>({}),hasRealProvider:()=>true}));
vi.mock('../../research/references/platformReferenceSearch',()=>({searchPlatformReferences:async(_profile:string,_platform:string,query:string)=>h.search('server',query),openPlatformReference:h.resolve}));
vi.mock('../../research/references/creativeReferenceDownload',()=>({readPublicReference:h.read}));
vi.mock('@gravity/core',async original=>({...await original<any>(),searchCreativeReferences:h.publicSearch,broadenCreativeWorkQueries:h.broaden,recommendCreativeWorks:h.rank}));
import {registerCreativeWorksIpc,readCreativeWorkChoice} from './creativeWorks';
const call=(name:string,...args:unknown[])=>h.handlers.get('creative:'+name)!(null,...args);
beforeEach(()=>{vi.clearAllMocks();h.searchKey.mockReturnValue(null);h.profile='p';h.assets=[];h.resolve.mockResolvedValue({embedUrl:'https://open.douyin.com/player/video?vid=7694973828481487779&autoplay=0'});h.broaden.mockResolvedValue(['小空间 整理 演示','收纳 前后对比']);h.guide={purpose:'product',platform:'xiaohongshu',background:'收纳架',audience:'小厨房',goal:'理解使用',resources:'实拍',presence:'hands',direction:'demonstrate',effect:'result',preferences:''};h.search.mockResolvedValue([{title:'作品',url:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12',snippet:'步骤'},{title:'话题',url:'https://www.xiaohongshu.com/search_result?keyword=收纳',snippet:'热点'}]);h.read.mockRejectedValue(Error('无公开指标'));h.rank.mockImplementation(async(_p,input)=>input.candidates.slice(0,3).map((work:any)=>({work,fit:'场景匹配',borrow:'可尝试按步骤',avoid:'不复制功效',needs:'需实拍',evidenceLevel:'metadata'})));h.fetch.mockImplementation(async()=>{h.assets.push({id:'ref',source:'reference',type:'video',filePath:'/tmp/ref.mp4'});return 'ref';});registerCreativeWorksIpc(()=>h.guide,h.fetch);});
it('只保留具体作品，页面读取失败不编指标，保存后才能选',async()=>{const set=await call('recommendWorks','t','video');expect(set.items).toHaveLength(1);expect(set.items[0].work.observation).toBeUndefined();expect(set.guidance.purpose).toBe('product');await expect(call('chooseWork','t','video',set.id,set.items[0].work.id,'demonstration')).rejects.toThrow('先加载');await call('previewWork','t','video',set.id,set.items[0].work.id);h.assets.push({id:'ref',source:'reference',type:'video',filePath:'/tmp/ref.mp4'},{taskId:'t',tags:['creative-work-preview','video'],createdAt:1,body:JSON.stringify({setId:set.id,workId:set.items[0].work.id,referenceId:'ref'})});await call('chooseWork','t','video',set.id,set.items[0].work.id,'demonstration');expect(readCreativeWorkChoice(h.assets,'t','video',h.guide,'收纳')?.borrow).toBe('demonstration');});
it('不接受跨任务ID、伪造作品或非法借鉴字段',async()=>{const set=await call('recommendWorks','t','video');await expect(call('chooseWork','other','video',set.id,set.items[0].work.id,'hook')).rejects.toThrow('当前任务');await expect(call('chooseWork','t','video',set.id,'fake','hook')).rejects.toThrow('不存在');await expect(call('chooseWork','t','video',set.id,set.items[0].work.id,'fake')).rejects.toThrow('借鉴');});
it('改条件后旧选择不能复用',async()=>{const set=await call('recommendWorks','t','video');await call('previewWork','t','video',set.id,set.items[0].work.id);h.assets.push({id:'ref',source:'reference',type:'video',filePath:'/tmp/ref.mp4'},{taskId:'t',tags:['creative-work-preview','video'],createdAt:1,body:JSON.stringify({setId:set.id,workId:set.items[0].work.id,referenceId:'ref'})});await call('chooseWork','t','video',set.id,set.items[0].work.id,'hook');h.guide={...h.guide,goal:'新目标'};expect(()=>readCreativeWorkChoice(h.assets,'t','video',h.guide,'收纳')).toThrow('条件已改变');await expect(call('chooseWork','t','video',set.id,set.items[0].work.id,'hook')).rejects.toThrow('条件');});
it('搜索中切换工作空间不写回结果',async()=>{h.search.mockImplementation(async()=>{h.profile='other';return [];});await expect(call('recommendWorks','t','video')).rejects.toThrow('切换');expect(h.assets).toHaveLength(0);});

it('本地导入的非平台参考也能预览，不伪造平台热度',async()=>{h.assets.push({id:'local',source:'reference',type:'video',filePath:'/tmp/local.mp4',title:'产品演示',sourceMeta:{platformUrl:'https://pitch.com/blog/example'},createdAt:1});const set=await call('recommendWorks','t','video');expect(set.items[0].work.id).toBe('local');const state=await call('workState','t','video');expect(state.set.items[0].work.localFile).toBe('/tmp/local.mp4');expect(state.set.items[0].work.observation).toBeUndefined();});
it('精确搜索无结果时自动扩大两轮，推荐真实的相似作品',async()=>{
 h.search.mockResolvedValueOnce([]).mockResolvedValueOnce([{title:'小空间整理演示',url:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12',snippet:'步骤演示'}]).mockResolvedValueOnce([]);
 const set=await call('recommendWorks','t','video');
 expect(h.search).toHaveBeenCalledTimes(3);expect(h.search.mock.calls[1][1]).toContain('小空间 整理 演示');expect(h.search.mock.calls[2][1]).toContain('收纳 前后对比');
 expect(set.items).toHaveLength(1);expect(set.notices.join('')).toContain('扩大');
});
it('已有候选被筛为空时仍扩大范围再比较，不在第一轮结束',async()=>{
 h.assets.push(...[1,2,3].map(i=>({id:'local'+i,source:'reference',type:'video',filePath:`/tmp/${i}.mp4`,title:'参考'+i,createdAt:i})));
 h.rank.mockResolvedValueOnce([]);
 const set=await call('recommendWorks','t','video');
 expect(h.broaden).toHaveBeenCalledTimes(1);expect(h.rank).toHaveBeenCalledTimes(2);expect(set.items.length).toBeGreaterThan(0);
});
it('全轮无真实作品时不伪造结果，最多搜索三次',async()=>{
 h.search.mockResolvedValue([]);const set=await call('recommendWorks','t','video');expect(set.items).toEqual([]);expect(h.search).toHaveBeenCalledTimes(3);
});
it('关键词生成失败仍执行两轮真实搜索，并记录具体阶段',async()=>{
 h.broaden.mockRejectedValueOnce(Error('相似搜索词返回为空'));
 h.search.mockResolvedValueOnce([]).mockResolvedValueOnce([{title:'相似表达作品',url:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12',snippet:'演示'}]).mockResolvedValueOnce([]);
 const set=await call('recommendWorks','t','video');expect(h.search).toHaveBeenCalledTimes(3);expect(set.items).toHaveLength(1);expect(set.diagnostics[0].source).toBe('platform-web:xiaohongshu');
});

it('预览只解析已保存候选ID，返回内嵌播放器且不下载视频',async()=>{
 const set=await call('recommendWorks','t','video'),work=set.items[0].work;
 const preview=await call('previewWork','t','video',set.id,work.id);
 expect(preview.webPreviewOpened).toBe(true);
 expect(h.resolve).toHaveBeenCalledWith('p','xiaohongshu',work.url,expect.any(Function));
 expect(h.fetch).not.toHaveBeenCalled();
});
it('服务端未配置时明确提示，停止重复付费请求但仍可使用本地参考',async()=>{
 h.search.mockRejectedValue(Error('平台暂未配置视频参考服务'));
 h.assets.push({id:'local',source:'reference',type:'video',filePath:'/tmp/local.mp4',title:'本地参考',createdAt:1});
 const set=await call('recommendWorks','t','video');expect(set.items).toHaveLength(1);expect(set.notices.join('')).toContain('未配置');expect(h.search).toHaveBeenCalledTimes(1);
});

it('重新进入页面时清理已保存的旧导航错误提示，不改动存储原记录',async()=>{
 const set=await call('recommendWorks','t','video');
 const asset=h.assets.find((a:any)=>a.id===set.id);const old=JSON.parse(asset.body);old.notices=["ERR_FAILED (-2) loading 'https://www.xiaohongshu.com/search_result?keyword=private'"];asset.body=JSON.stringify(old);
 const state=await call('workState','t','video');expect(state.set.notices[0]).toContain('重新推荐具体作品');expect(state.set.notices[0]).not.toContain('ERR_FAILED');expect(asset.body).toContain('ERR_FAILED');
});

it('可以取消已选或失效的参考，重新读取仍为自主创作且保留参考资产',async()=>{
 h.assets.push({id:'oldchoice',taskId:'t',tags:['creative-work-choice','video'],createdAt:Date.now()+1000,body:JSON.stringify({guidance:{},topic:'旧方向'})},{id:'ref',source:'reference',type:'video',filePath:'/tmp/ref.mp4'});
 await call('clearWork','t','video');
 expect(readCreativeWorkChoice(h.assets,'t','video',h.guide,'收纳')).toBeUndefined();
 expect(h.assets.some(a=>a.id==='ref')).toBe(true);
 expect((await call('workState','t','video')).choice).toBeUndefined();
});
it('同平台检索需要登录时，产品官网录屏不会被用来凑作品推荐',async()=>{
 h.assets.push({id:'own',source:'reference',type:'video',filePath:'/tmp/office.mp4',title:'官网办公演示',createdAt:1});
 h.search.mockRejectedValue(Error('平台需要登录'));
 const set=await call('recommendWorks','t','video',true);
 expect(set.items).toEqual([]);
 expect(set.notices.length).toBeGreaterThan(0);
});

it('平台登录拦截后仍可按相似场景在公开索引找到同平台具体作品',async()=>{
 h.search.mockRejectedValue(Error('平台需要登录'));h.searchKey.mockReturnValue('test');
 h.publicSearch.mockResolvedValueOnce([]).mockResolvedValue([{title:'小厨房',url:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12',snippet:'演示'}]);
 const result=await call('recommendWorks','t','video',true);
 expect(result.items).toHaveLength(1);expect(h.search).toHaveBeenCalledTimes(1);
 expect(result.diagnostics.some((d:any)=>d.source==='public-index:xiaohongshu'&&d.accepted===1)).toBe(true);
 expect(result.items[0].work.observation).toBeUndefined();
});
