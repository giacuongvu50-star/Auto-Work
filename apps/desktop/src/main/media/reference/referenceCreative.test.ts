import {beforeEach,it,expect,vi} from 'vitest';
const h=vi.hoisted(()=>({handlers:new Map<string,Function>(),assets:[] as any[],profile:'p',task:{id:'t',format:'note',topic:'任务'},provider:vi.fn(),pick:vi.fn()}));
vi.mock('electron',async()=>({app:{getPath:(await import('node:os')).tmpdir},nativeImage:{createFromBuffer:()=>({isEmpty:()=>true})},dialog:{showOpenDialog:h.pick},shell:{openExternal:vi.fn()}}));
vi.mock('./referencePlaybackRecording',()=>({recordReferencePlayback:vi.fn()}));
vi.mock('./referencePlaybackCapture',()=>({captureReferencePlayback:vi.fn()}));
vi.mock('../../research/references/creativeReferenceBrowser',()=>({downloadTaskReference:vi.fn()}));
vi.mock('../../ipcSecurity',()=>({secureHandle:(name:string,fn:Function)=>h.handlers.set(name,fn)}));
vi.mock('../../repo',()=>({nameIndependentCreationFromIntent:vi.fn(),getActiveProfile:async()=>({id:h.profile,kind:"product",name:"产品"}),getActiveProfileId:()=>h.profile,getPlanTask:async()=>h.task,listAssets:async()=>h.assets,addAsset:vi.fn(),getContent:vi.fn(),updateContent:vi.fn(),saveContent:vi.fn(),setTaskStatus:vi.fn()}));
vi.mock('../../agent/draftTaskGuard',()=>({draftTaskError:async()=>null}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:vi.fn()}));
vi.mock('../../llmProvider',()=>({currentProvider:h.provider,hasRealProvider:()=>true}));
vi.mock('../../secrets',()=>({getMiniMaxKey:()=> 'test-only'}));
vi.mock('../../events',()=>({emitToRenderer:vi.fn()}));
vi.mock('./referenceCreativeRender',()=>({sampleCreativeMedia:vi.fn(),renderReferenceCreative:vi.fn(),creativeImageData:vi.fn(),videoDuration:vi.fn()}));
vi.mock('../usage/videoQuota',()=>({loadVideoQuota:vi.fn(),VIDEO_QUOTA_SPEC:{}}));
vi.mock('../video/videoSettings',()=>({videosUsedToday:vi.fn(),recordVideoUsage:vi.fn()}));
vi.mock('../usage/dailyQuota',()=>({quotaExceededMessage:vi.fn()}));
import {registerReferenceCreativeIpc} from './referenceCreative';
beforeEach(()=>{h.assets=[];h.profile='p';h.provider.mockClear();registerReferenceCreativeIpc();});
const call=(name:string,...args:unknown[])=>h.handlers.get('creative:'+name)!(null,...args);
it('后端拒绝只有标题链接的参考，不能绕过界面直接分析',async()=>{h.assets=[{id:'r',type:'image',source:'reference'}];await expect(call('analyze','t','image','r',['o'])).rejects.toThrow('实际参考');expect(h.provider).not.toHaveBeenCalled();});
it('参考作品不能充当自有素材',async()=>{h.assets=[{id:'r',type:'image',source:'reference',filePath:'/r'},{id:'o',type:'image',source:'reference',filePath:'/o'}];await expect(call('analyze','t','image','r',['o'])).rejects.toThrow('自有素材');});
it('未完成拆解不能直接生成',async()=>{await expect(call('render','t','image','missing')).rejects.toThrow('制作单不存在');});
it('验收不能绕过四项检查',async()=>{await expect(call('review','t','image','out',true,'',[])).rejects.toThrow('完成参考');});
it('拒收必须记录具体问题',async()=>{await expect(call('review','t','image','out',false,'',[])).rejects.toThrow('写明');});
it('错误任务类型不进入生成',async()=>{await expect(call('render','t','video','draft')).rejects.toThrow('对应类型');});
it('没有工作空间不允许导入',async()=>{h.profile='';await expect(call('import','t','image','')).rejects.toThrow('当前工作空间');});

it('真实截图进入自有素材列表，不遗漏产品证据',async()=>{h.assets=[{id:'shot',type:'screenshot',source:'user',filePath:'/shot.png'},{id:'ref',type:'image',source:'reference',filePath:'/ref.png'}];const state=await call('state','t','image');expect(state.materials.map((a:any)=>a.id)).toEqual(['shot']);});

it('制作单失败后复用相同文件的视觉拆解，不重复调用视觉服务',async()=>{
  const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'creative-cache-test-')),file=path.join(dir,'source.png');fs.writeFileSync(file,'test-only-media');
  const repo=await import('../../repo'),opener=await import('../../assets/library/assetOpen'),renderer=await import('./referenceCreativeRender');
  vi.mocked(opener.checkedAssetPath).mockResolvedValue(file);
  vi.mocked(renderer.sampleCreativeMedia).mockResolvedValue({data:'data:image/png;base64,dGVzdA==',times:[]});
  vi.mocked(repo.addAsset).mockImplementation(async a=>{h.assets.push(a);return {inserted:true}});
  const analysis={hook:'可见焦点',composition:'构图',rhythm:'层级',selling:'卖点',evidence:['可见证据'],limits:'未知',palette:'light'};
  const fetchMock=vi.fn().mockResolvedValue({ok:true,json:async()=>({content:JSON.stringify(analysis)})});vi.stubGlobal('fetch',fetchMock);
  const plan={title:'标题',body:'配文',palette:'light',layout:'hero',shots:[{assetId:'o',durationSec:4,heading:'标题',caption:'说明',narration:'台词',reason:'证据'}]};
  const complete=vi.fn().mockResolvedValueOnce({finishReason:'length',content:''}).mockResolvedValueOnce({finishReason:'length',content:''}).mockResolvedValueOnce({finishReason:'stop',content:JSON.stringify(plan)});h.provider.mockReturnValue({complete});
  h.assets=[{id:'r',type:'image',source:'reference',filePath:file,title:'参考'},{id:'o',type:'screenshot',source:'user',filePath:file,title:'自己的截图'}];
  Object.assign(h.task,{channel:'xiaohongshu'});
  h.assets.push({id:'g',profileId:'p',taskId:'t',tags:['creative-guidance','image'],body:JSON.stringify(guide),createdAt:1},
    {id:'learned',profileId:'p',tags:['account-knowledge'],title:'任务开头',body:JSON.stringify({body:'先展示实际过程，再解释步骤'}),createdAt:2},
    {id:'foreign',profileId:'another',tags:['account-knowledge'],title:'任务开头',body:JSON.stringify({body:'其他空间不可带入'}),createdAt:3},
    {id:'unrelated',profileId:'p',tags:['account-knowledge'],title:'天文星座',body:JSON.stringify({body:'不相干的天文笔记'}),createdAt:4});

  try{
    await expect(call('analyze','t','image','r',['o'])).rejects.toThrow('未完整');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await call('analyze','t','image','r',['o']);expect(fetchMock).toHaveBeenCalledTimes(2);expect(complete).toHaveBeenCalledTimes(3);
    const prompt=JSON.stringify(complete.mock.calls[2]);expect(prompt).toContain('先展示实际过程');expect(prompt).toContain('learned');expect(prompt).not.toContain('其他空间不可带入');expect(prompt).not.toContain('不相干的天文笔记');
  }finally{vi.unstubAllGlobals();fs.rmSync(dir,{recursive:true});}
});

const guide={purpose:'account',platform:'xiaohongshu',background:'学做饭',audience:'',goal:'分享过程',resources:'每周两晚',presence:'hands',direction:'record',effect:'result',preferences:''};
it('引导平台必须与所属任务一致，不能生成抖音方案关联到小红书任务',async()=>{
 Object.assign(h.task,{channel:'xiaohongshu'});
 await expect(call('saveGuidance','t','image',{...guide,platform:'douyin'})).rejects.toThrow('平台一致');
});
it('引导按工作空间、任务和类型保存，保存不调用模型',async()=>{
 Object.assign(h.task,{channel:'xiaohongshu'});const repo=await import('../../repo');
 await call('saveGuidance','t','image',guide);
 expect(repo.addAsset).toHaveBeenCalledWith(expect.objectContaining({taskId:'t',profileId:'p',tags:['creative-guidance','image'],body:JSON.stringify(guide)}));expect(h.provider).not.toHaveBeenCalled();
});
it('方向改变后后端拒绝使用旧方案继续制作',async()=>{
 h.assets=[{id:'guide_new',taskId:'t',tags:['creative-guidance','image'],body:JSON.stringify(guide),createdAt:2},{id:'brief_old',taskId:'t',tags:['creative-draft'],body:JSON.stringify({id:'brief_old',taskId:'t',kind:'image',topic:'任务',materialIds:['o'],plan:{title:'标题',body:'说明',palette:'light',layout:'hero',shots:[{assetId:'o',durationSec:4,heading:'标题',caption:'说明',narration:'台词',reason:'依据'}]}})}];
 await expect(call('render','t','image','brief_old')).rejects.toThrow('创作方向已更新');
});
it('复盘限制长度并保留用户来源，不将其写成平台指标',async()=>{
 await expect(call('saveReflection','t','image',' ')).rejects.toThrow('复盘');
 const repo=await import('../../repo');await call('saveReflection','t','image','暂无平台数据，制作花了两小时，下次只缩短开头');
 expect(repo.addAsset).toHaveBeenCalledWith(expect.objectContaining({kind:'real',title:'用户填写的创作复盘',tags:['creative-reflection','image']}));
});
it('任务改平台后旧方向不能继续分析或制作',async()=>{
 Object.assign(h.task,{channel:'douyin'});h.assets=[{id:'g',taskId:'t',tags:['creative-guidance','image'],body:JSON.stringify(guide),createdAt:1}];
 await expect(call('analyze','t','image','ref',['own'])).rejects.toThrow('任务平台已改变');
 h.assets.push({id:'brief_changed',taskId:'t',tags:['creative-draft'],body:JSON.stringify({id:'brief_changed',taskId:'t',kind:'image',topic:'任务',guidance:guide,materialIds:['o'],plan:{title:'标题',body:'说明',palette:'light',layout:'hero',shots:[{assetId:'o',durationSec:4,heading:'标题',caption:'说明',narration:'台词',reason:'依据'}]}})});
 await expect(call('render','t','image','brief_changed')).rejects.toThrow('任务平台已改变');
 Object.assign(h.task,{channel:'xiaohongshu'});
});

it('后端禁止用旧借鉴选择的制作单继续渲染',async()=>{
 const draft={id:'brief_old',taskId:'t',topic:'任务',kind:'image',referenceId:'r',materialIds:['o'],plan:{title:'旧方案',body:'说明',palette:'light',layout:'hero',shots:[{assetId:'o',durationSec:4,heading:'标题',caption:'说明',narration:'台词',reason:'依据'}]},workChoice:{setId:'old',borrow:'hook'}};
 h.assets=[{id:'brief_old',taskId:'t',tags:['creative-draft'],body:JSON.stringify(draft)}];
 await expect(call('render','t','image','brief_old')).rejects.toThrow('参考作品或借鉴部分已更新');
});

it('关联素材独立持久化，不改写原素材，取消仅更新关联记录',async()=>{
 const repo=await import('../../repo');
 vi.mocked(repo.addAsset).mockImplementation(async a=>{h.assets.push(a);return {inserted:true};});
 h.assets=[{id:'own',title:'已有截图',type:'image',source:'user',filePath:'/assets/own.png',tags:[],createdAt:1}];
 await call('selectMaterials','t','image',['own']);
 expect((await call('state','t','image')).selectedMaterialIds).toEqual(['own']);
 expect(h.assets[0].taskId).toBeUndefined();
 await call('selectMaterials','t','image',[]);
 expect((await call('state','t','image')).selectedMaterialIds).toEqual([]);
 expect(h.assets.find(a=>a.id==='own')).toBeTruthy();
 await expect(call('selectMaterials','t','image',['foreign'])).rejects.toThrow('不可用');
});

it('七份素材通过 IPC 保存和重新读取，原素材与任务要求不被改写',async()=>{
 const repo=await import('../../repo');
 vi.mocked(repo.addAsset).mockImplementation(async a=>{h.assets.push(a);return {inserted:true};});
 h.assets=Array.from({length:7},(_,i)=>({id:`m${i}`,title:`素材${i}`,type:'image',source:'user',filePath:`/assets/${i}.png`,createdAt:1}));
 const ids=h.assets.map(a=>a.id),taskBefore=JSON.stringify(h.task);
 await call('selectMaterials','t','image',ids);
 expect((await call('state','t','image')).selectedMaterialIds).toEqual(ids);
 expect(JSON.stringify(h.task)).toBe(taskBefore);
 expect(h.assets.slice(0,7).every(a=>!a.taskId)).toBe(true);
});

it('已有关联六份时仍能上传第七份并保留原有关联',async()=>{
 const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os'),repo=await import('../../repo');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'creative-pool-upload-')),source=path.join(dir,'extra.png');fs.writeFileSync(source,'test-media');
 const originalProfile=h.profile;h.profile=path.basename(dir);
 const destination=path.join(os.tmpdir(),'assets',h.profile);
 try {
  vi.mocked(repo.addAsset).mockImplementation(async a=>{h.assets.push(a);return {inserted:true};});
  const ids=Array.from({length:6},(_,i)=>`m${i}`);
  h.assets=ids.map(id=>({id,taskId:'t',title:id,type:'image',source:'user',filePath:source,createdAt:1}));
  h.pick.mockResolvedValue({canceled:false,filePaths:[source]});
  const uploaded=await call('importOwn','t','image');
  expect(uploaded).toHaveLength(1);
  expect((await call('state','t','image')).selectedMaterialIds).toEqual([...ids,...uploaded]);
 }finally{h.profile=originalProfile;fs.rmSync(dir,{recursive:true,force:true});fs.rmSync(destination,{recursive:true,force:true});}
});

it('无参考方案可完成分析、制作和验收，不伪造参考资产或要求参考检查',async()=>{
 const fs=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
 const repo=await import('../../repo'),opener=await import('../../assets/library/assetOpen'),renderer=await import('./referenceCreativeRender');
 const priorProfile=h.profile;h.profile='original-'+Date.now();const dir=path.join(os.tmpdir(),'assets',h.profile);fs.mkdirSync(dir,{recursive:true});const own=path.join(dir,'own.png');fs.writeFileSync(own,'own-media');
 try {
  h.assets=[{id:'own',taskId:'t',type:'screenshot',source:'user',filePath:own,title:'自己的截图',tags:[],createdAt:1}];
  vi.mocked(repo.addAsset).mockImplementation(async a=>{h.assets.push(a);return {inserted:true};});
  vi.mocked(opener.checkedAssetPath).mockImplementation(async(_root,p)=>String(p));
  vi.mocked(renderer.sampleCreativeMedia).mockResolvedValue({data:'data:image/png;base64,dGVzdA==',times:[]});
  const analysis={hook:'可见焦点',composition:'构图',rhythm:'层级',selling:'卖点',evidence:['自己的画面证据'],limits:'未知',palette:'light'};
  const fetchMock=vi.fn().mockResolvedValue({ok:true,json:async()=>({content:JSON.stringify(analysis)})});vi.stubGlobal('fetch',fetchMock);
  const plan={title:'自己的方案',body:'配文',palette:'light',layout:'hero',shots:[{assetId:'own',durationSec:4,heading:'标题',caption:'说明',narration:'台词',reason:'素材证据'}]};
  const complete=vi.fn().mockResolvedValue({content:JSON.stringify(plan)});h.provider.mockReturnValue({complete});
  const draft=await call('analyze','t','image',undefined,['own']);
  expect(draft.mode).toBe('original');expect(draft.referenceId).toBeUndefined();expect(draft.analysis).toBeUndefined();expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(JSON.parse(complete.mock.calls[0][0].messages[1].content).reference).toBeUndefined();
  vi.mocked(renderer.renderReferenceCreative).mockImplementation(async(_p,materials,_kind,outputDir)=>{expect([...materials.keys()]).toEqual(['own']);const filePath=path.join(outputDir,'image.png');fs.writeFileSync(filePath,'rendered');return {filePath} as any;});
  const output=await call('render','t','image',draft.id);expect(fs.existsSync(output.filePath)).toBe(true);
  await call('review','t','image',output.id,true,'',['facts','visual','text']);
  expect(h.assets.some(a=>a.tags?.includes('creative-review')&&JSON.parse(a.body).accepted)).toBe(true);
  expect(h.assets.some(a=>a.source==='reference')).toBe(false);
 }finally{h.profile=priorProfile;vi.unstubAllGlobals();fs.rmSync(dir,{recursive:true,force:true});}
});

it('修改单个镜头的运动后通过 IPC 保存并读回新版本，旧方案与其他镜头保留',async()=>{
 const repo=await import('../../repo'),previousFormat=h.task.format;
 h.task.format='video_script';
 const shot={assetId:'own',durationSec:5,heading:'方案结果',caption:'真实截图',narration:'这是结果',reason:'素材证据'};
 const plan={title:'案例',body:'说明',palette:'dark',layout:'hero',shots:[shot,{...shot,heading:'第二段'},{...shot,heading:'第三段'}]};
 const draft={id:'brief_motion_old',taskId:'t',kind:'video',topic:'任务',materialIds:['own'],plan};
 h.assets=[{id:draft.id,taskId:'t',tags:['creative-draft'],body:JSON.stringify(draft),createdAt:1}];
 vi.mocked(repo.addAsset).mockImplementation(async a=>{h.assets.push(a);return {inserted:true};});
 try{
  const next=await call('revise','t','video',draft.id,{...plan,shots:plan.shots.map((s,i)=>i===1?{...s,motion:'pan',framing:'middle'}:s)});
  const state=await call('state','t','video'),saved=state.drafts.find((d:any)=>d.id===next.id);
  expect(saved.plan.shots[1]).toMatchObject({motion:'pan',framing:'middle'});
  expect(saved.plan.shots[0]).toEqual(shot);expect(saved.plan.shots[2]).toEqual(plan.shots[2]);
  expect(JSON.parse(h.assets[0].body).plan).toEqual(plan);expect(next.id).not.toBe(draft.id);
  expect(h.provider).not.toHaveBeenCalled();
 }finally{h.task.format=previousFormat;}
});

it('视觉返回无效时针对字段重新观察同一张图，最多修正一次',async()=>{
 const {vision}=await import('./referenceCreative');
 const analysis={hook:'焦点',composition:'构图',rhythm:'层级',selling:'事实展示',evidence:['可见证据'],limits:'未知',palette:'light'};
 const fetchMock=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({content:JSON.stringify({...analysis,limits:''})})}).mockResolvedValueOnce({ok:true,json:async()=>({content:JSON.stringify(analysis)})});
 vi.stubGlobal('fetch',fetchMock);const onRepair=vi.fn();
 try {
  await expect(vision('test-only','data:image/png;base64,dGVzdA==','分析此图',{onRepair})).resolves.toMatchObject(analysis);
  expect(fetchMock).toHaveBeenCalledTimes(2);expect(onRepair).toHaveBeenCalledOnce();
  const first=JSON.parse(fetchMock.mock.calls[0][1].body),second=JSON.parse(fetchMock.mock.calls[1][1].body);
  expect(second.image_url).toBe(first.image_url);expect(second.prompt).toContain('观察局限为空');expect(second.prompt).toContain('不编造证据');
 } finally {vi.unstubAllGlobals();}
});
it('视觉服务鉴权失败只请求一次，指出失败阶段',async()=>{
 const {vision}=await import('./referenceCreative');const fetchMock=vi.fn().mockResolvedValue({ok:false});vi.stubGlobal('fetch',fetchMock);
 try {await expect(vision('test-only','data:image/png;base64,dGVzdA==','分析')).rejects.toThrow('素材分析未完成');expect(fetchMock).toHaveBeenCalledOnce();}finally{vi.unstubAllGlobals();}
});
it('新一轮反馈对照对应上一版方案，不混合旧的相反意见',async()=>{
 const {readCreativeRevision}=await import('./referenceCreative');
 const plan={title:'旧标题',body:'原配文',palette:'light',layout:'hero',shots:[{assetId:'o',durationSec:4,heading:'原画面',caption:'说明',narration:'',reason:'素材证据'}]};
 const draft={id:'brief_feedback',taskId:'t',kind:'image',materialIds:['o'],plan};
 const assets=[{id:draft.id,taskId:'t',tags:['creative-draft'],body:JSON.stringify(draft)},
 {id:'old',taskId:'t',tags:['creative-review'],createdAt:1,body:JSON.stringify({draftId:draft.id,accepted:false,note:'改成深色'})},
 {id:'new',taskId:'t',tags:['creative-review'],createdAt:2,body:JSON.stringify({draftId:draft.id,accepted:false,note:'改成明亮浅色'})}];
 expect(readCreativeRevision(assets as any,'t','image')).toEqual({note:'改成明亮浅色',plan});
 expect(readCreativeRevision(assets as any,'other','image')).toBeUndefined();
 assets.push({id:'accepted',taskId:'t',tags:['creative-review'],createdAt:3,body:JSON.stringify({draftId:draft.id,accepted:true,note:''})});
 expect(readCreativeRevision(assets as any,'t','image')).toBeUndefined();
});

it('排版预览不能使用其他任务的制作单，也不能走视频制作',async()=>{
 h.assets=[{id:'other',taskId:'foreign',tags:['creative-draft']}];
 await expect(call('preview','t','other')).rejects.toThrow('制作单不存在');
 await expect(call('preview','t','../other')).rejects.toThrow('编号无效');
 const original=h.task.format;h.task.format='video_script';
 try{await expect(call('preview','t','other')).rejects.toThrow('对应类型');}finally{h.task.format=original;}
 expect(h.provider).not.toHaveBeenCalled();
});

it('从个人记录改为产品推广后，不再把旧方案的局部修改意见当新任务主线',async()=>{
 const {readCreativeRevision}=await import('./referenceCreative');
 const plan={title:'旧教程',body:'只讲示例项目',palette:'light',layout:'hero',shots:[{assetId:'own',durationSec:4,heading:'整理案例',caption:'案例内容',reason:'原素材',narration:''}]};
 const draft={id:'old',taskId:'t',kind:'image',materialIds:['own'],guidance:guide,plan};
 const assets=[{id:'old',taskId:'t',tags:['creative-draft'],body:JSON.stringify(draft),createdAt:1},{id:'r',taskId:'t',tags:['creative-review'],body:JSON.stringify({draftId:'old',accepted:false,note:'保留原教程，只改颜色'}),createdAt:2}];
 expect(readCreativeRevision(assets as any,'t','image',{...guide,purpose:'product',direction:'demonstrate'} as any)).toBeUndefined();
 expect(readCreativeRevision(assets as any,'t','image',guide as any)?.note).toBe('保留原教程，只改颜色');
});

it('六页任务拒绝旧拼图；逐页保存、逐页验收并关联封面和全部素材',async()=>{
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path'),crypto=await import('node:crypto');
 const repo=await import('../../repo'),opener=await import('../../assets/library/assetOpen'),renderer=await import('./referenceCreativeRender');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'creative-six-')),file=path.join(dir,'own.png');fs.writeFileSync(file,'source');
 const prior={...h.task};Object.assign(h.task,{channel:'xiaohongshu',contentId:'c'});
 const before={id:'c',taskId:'t',variants:[{id:'v',mediaKind:'images',coverIdea:'独立封面',mediaPlan:['封面','起点','需求','结构','示例','收尾']}],usedAssetIds:[],revision:'r'} as any;
 vi.mocked(repo.getContent).mockResolvedValue(before);
 vi.mocked(opener.checkedAssetPath).mockImplementation(async(_root,p)=>String(p));
 vi.mocked(repo.addAsset).mockImplementation(async a=>{h.assets.push(a);return {inserted:true};});
 const shot={assetId:'own',durationSec:4,heading:'具体问题',caption:'案例示意',narration:'',reason:'实际素材'};
 const old={id:'old_six',taskId:'t',kind:'image',mode:'original',topic:'任务',materialIds:['own'],fingerprints:{own:crypto.createHash('sha256').update('source').digest('hex')},plan:{title:'标题',body:'配文',palette:'light',layout:'hero',shots:[shot]}};
 h.assets=[{id:'own',taskId:'t',type:'image',source:'user',filePath:file,tags:[],createdAt:1},{id:old.id,taskId:'t',tags:['creative-draft'],body:JSON.stringify(old),createdAt:2}] as any[];
 try{
  await expect(call('render','t','image',old.id)).rejects.toThrow('6张独立图片');
  const plan={...old.plan,imageDelivery:{count:6,cover:true},shots:Array.from({length:6},(_,i)=>({...shot,role:i?'content':'cover'}))};
  const next=await call('revise','t','image',old.id,plan);
  const paths=Array.from({length:6},(_,i)=>{const p=path.join(dir,`page${i}.png`);fs.writeFileSync(p,'page'+i);return p;});
  vi.mocked(renderer.renderReferenceCreative).mockResolvedValue({filePath:paths[0],filePaths:paths,durationSec:0});
  const output=await call('render','t','image',next.id),pages=JSON.parse(output.body).pages;
  expect(pages).toHaveLength(6);expect(new Set(pages.map((p:any)=>p.assetId)).size).toBe(6);
  fs.writeFileSync(paths[4],'changed');await expect(call('review','t','image',output.id,true,'',['facts','visual','text'])).rejects.toThrow('文件已改变');
  fs.writeFileSync(paths[4],'page4');await call('review','t','image',output.id,true,'',['facts','visual','text']);
  expect(repo.updateContent).toHaveBeenLastCalledWith('c',expect.objectContaining({usedAssetIds:pages.map((p:any)=>p.assetId),variants:[expect.objectContaining({coverAssetId:output.id,mediaPlan:expect.any(Array)}),before.variants[0]]}));
 }finally{for(const key of Object.keys(h.task))delete (h.task as any)[key];Object.assign(h.task,prior);vi.mocked(repo.getContent).mockReset();fs.rmSync(dir,{recursive:true,force:true});}
});

it('新导入参考绑定当前任务，重新进入时可以识别归属',async()=>{
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path'),repo=await import('../../repo');
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'gravity-reference-owner-')),source=path.join(folder,'sample.png');
 fs.writeFileSync(source,'test-only');h.task.format='note';h.pick.mockResolvedValueOnce({canceled:false,filePaths:[source]});
 vi.mocked(repo.addAsset).mockImplementation(async a=>{h.assets.push(a);return {inserted:true};});
 try{const id=await call('import','t','image','');expect(h.assets.find(a=>a.id===id)).toMatchObject({taskId:'t',profileId:'p',source:'reference',type:'image'});}
 finally{for(const asset of h.assets)if(asset.filePath&&asset.source==='reference')fs.rmSync(asset.filePath,{force:true});fs.rmSync(folder,{recursive:true,force:true});}
});
it('创作想法独立保存到当前任务，并校验长度',async()=>{
 const repo=await import('../../repo');h.task.format='note';await call('saveIntent','t','image','借鉴构图，用自己的日常');
 expect(repo.addAsset).toHaveBeenCalledWith(expect.objectContaining({taskId:'t',profileId:'p',body:'借鉴构图，用自己的日常',tags:['task-creative-intent']}));
 await expect(call('saveIntent','t','image','a'.repeat(4001))).rejects.toThrow('4000');
});

it('另一任务重复使用同一来源时复制现有文件，不再下载且不移动原任务参考',async()=>{
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reference-reuse-')),file=path.join(dir,'original.png');fs.writeFileSync(file,'original-reference');
 const repo=await import('../../repo'),opener=await import('../../assets/library/assetOpen'),reader=await import('../../research/references/creativeReferenceBrowser');
 vi.mocked(opener.checkedAssetPath).mockImplementation(async(_root,p)=>String(p));vi.mocked(reader.downloadTaskReference).mockClear();vi.mocked(repo.addAsset).mockClear();
 h.task.format='note';h.assets=[{id:'old-reference',profileId:'p',taskId:'another-task',source:'reference',type:'image',filePath:file,title:'原参考',tags:['creative-reference'],sourceMeta:{platformUrl:'https://xhslink.com/a/example'},createdAt:1}];
 let saved:any;
 try{await call('fetchReference','t','image','复制打开 https://xhslink.com/a/example','当前任务参考');saved=vi.mocked(repo.addAsset).mock.calls[0][0];expect(saved).toMatchObject({taskId:'t',profileId:'p',title:'当前任务参考'});expect(saved.id).not.toBe('old-reference');expect(saved.filePath).not.toBe(file);expect(fs.readFileSync(saved.filePath,'utf8')).toBe('original-reference');expect(fs.readFileSync(file,'utf8')).toBe('original-reference');expect(reader.downloadTaskReference).not.toHaveBeenCalled();expect(h.assets[0].taskId).toBe('another-task');}
 finally{if(saved?.filePath)fs.rmSync(saved.filePath,{force:true});fs.rmSync(dir,{recursive:true,force:true});}
});
it('失效缓存和其他工作空间的记录不能阻止重新下载',async()=>{
 const opener=await import('../../assets/library/assetOpen'),reader=await import('../../research/references/creativeReferenceBrowser');vi.mocked(opener.checkedAssetPath).mockRejectedValue(new Error('文件不存在'));vi.mocked(reader.downloadTaskReference).mockRejectedValue(new Error('测试下载路径'));
 h.task.format='note';h.assets=[{id:'gone',taskId:'t',profileId:'p',source:'reference',type:'image',filePath:'/gone',sourceMeta:{platformUrl:'https://example.com/a'}},{id:'foreign',taskId:'t',profileId:'other',source:'reference',type:'image',filePath:'/foreign',sourceMeta:{platformUrl:'https://example.com/a'}}];
 await expect(call('fetchReference','t','image','https://example.com/a','参考')).rejects.toThrow('测试下载路径');expect(reader.downloadTaskReference).toHaveBeenCalled();
});

it('播放画面保存为采样参考并保留真实分析，不伪造原视频文件',async()=>{
 const capture=await import('./referencePlaybackCapture'),repo=await import('../../repo');h.task.format='video_script';
 vi.mocked(capture.captureReferencePlayback).mockResolvedValue({version:1,duration:30,frames:[{time:3,filePath:'/frames/3.png'}],sheetPath:'/frames/sheet.png'});
 const result={hook:'分屏呈现日常场景',composition:'上下分屏',rhythm:'无法从单帧确认连续动作',selling:'不可判断',evidence:['下方有人物在街道中'],limits:'没有声音，仅一帧画面',palette:'light'};
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({content:JSON.stringify(result)})}));vi.mocked(repo.addAsset).mockClear();
 try{await call('capturePlayback','t','分享 https://v.douyin.com/example');const asset=vi.mocked(repo.addAsset).mock.calls[0][0];expect(asset).toMatchObject({taskId:'t',type:'video',source:'reference',tags:['creative-reference','reference-playback-frames']});expect(asset.filePath).toBeUndefined();expect(JSON.parse(asset.body!).analysis).toContain('没有声音');expect(asset.sourceMeta?.styleHint).toContain('离散采样');}
 finally{vi.unstubAllGlobals();h.task.format='note';}
});

it('完整播放录制保存双轨文件与任务归属，不调用图片模型冒充音视频分析',async()=>{
 const recorder=await import('./referencePlaybackRecording'),repo=await import('../../repo');
 const previous=h.task.format;h.task.format='video_script';vi.mocked(repo.addAsset).mockClear();
 vi.mocked(recorder.recordReferencePlayback).mockResolvedValue({filePath:'/tmp/recorded.webm',duration:30,width:640,height:360,source:'https://www.douyin.com/video/123',audio:'reference-tab',capture:'continuous-playback',analysis:'pending'});
 try{await call('recordPlayback','t','分享 https://v.douyin.com/example');const asset=vi.mocked(repo.addAsset).mock.calls[0][0];expect(asset).toMatchObject({taskId:'t',profileId:'p',filePath:'/tmp/recorded.webm',tags:['creative-reference','reference-playback-recording']});expect(JSON.parse(asset.body!).analysis).toBe('pending');expect(asset.sourceMeta?.styleHint).toContain('尚未完成音视频联合分析');expect(h.provider).not.toHaveBeenCalled();}
 finally{h.task.format=previous;}
});
it('录制中断不保存假成功资产',async()=>{
 const recorder=await import('./referencePlaybackRecording'),repo=await import('../../repo');
 const previous=h.task.format;h.task.format='video_script';vi.mocked(repo.addAsset).mockClear();
 vi.mocked(recorder.recordReferencePlayback).mockRejectedValue(Error('已取消参考录制'));
 try{await expect(call('recordPlayback','t','https://v.douyin.com/example')).rejects.toThrow('已取消');expect(repo.addAsset).not.toHaveBeenCalled();}finally{h.task.format=previous;}
});

it.each(['请手动完成安全验证','平台需要登录','参考窗口已关闭','工作空间已切换','参考页面加载超时'])('读取失败 %s 不自动开始录制',async message=>{
 const reader=await import('../../research/references/creativeReferenceBrowser'),recorder=await import('./referencePlaybackRecording');
 const previous=h.task.format;h.task.format='video_script';vi.mocked(recorder.recordReferencePlayback).mockClear();vi.mocked(reader.downloadTaskReference).mockRejectedValue(Error(message));
 try{await expect(call('fetchReference','t','video','https://v.douyin.com/example','参考')).rejects.toThrow(message);expect(recorder.recordReferencePlayback).not.toHaveBeenCalled();}finally{h.task.format=previous;}
});
it('已有完整视频直接复用，既不下载也不再次录制',async()=>{
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
 const reader=await import('../../research/references/creativeReferenceBrowser'),recorder=await import('./referencePlaybackRecording'),opener=await import('../../assets/library/assetOpen');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reference-reuse-')),file=path.join(dir,'recording.webm');fs.writeFileSync(file,'existing-recording');
 const previous=h.task.format;h.task.format='video_script';vi.mocked(reader.downloadTaskReference).mockClear();vi.mocked(recorder.recordReferencePlayback).mockClear();vi.mocked(opener.checkedAssetPath).mockResolvedValue(file);
 h.assets=[{id:'existing',profileId:'p',taskId:'t',source:'reference',type:'video',filePath:file,sourceMeta:{platformUrl:'https://v.douyin.com/example'}}];
 try{expect(await call('fetchReference','t','video','https://v.douyin.com/example','参考')).toBe('existing');expect(reader.downloadTaskReference).not.toHaveBeenCalled();expect(recorder.recordReferencePlayback).not.toHaveBeenCalled();}
 finally{h.task.format=previous;fs.rmSync(dir,{recursive:true,force:true});}
});

it('完整文件下载成功只保存一次，不额外录制或采样',async()=>{
 const fs=await import('node:fs'),os=await import('node:os'),path=await import('node:path');
 const reader=await import('../../research/references/creativeReferenceBrowser'),recorder=await import('./referencePlaybackRecording'),opener=await import('../../assets/library/assetOpen'),repo=await import('../../repo');
 const previous=h.task.format;h.task.format='video_script';h.profile='unified-download-'+Date.now();const dir=path.join(os.tmpdir(),'assets',h.profile);
 vi.mocked(reader.downloadTaskReference).mockResolvedValue({bytes:Buffer.from('downloaded-media'),ext:'.mp4',url:'https://cdn.example/video.mp4',type:'video/mp4',title:'参考视频'});vi.mocked(recorder.recordReferencePlayback).mockClear();vi.mocked(repo.addAsset).mockClear();vi.mocked(opener.checkedAssetPath).mockImplementation(async(_root,p)=>String(p));
 try{await call('fetchReference','t','video','https://v.douyin.com/example','参考');expect(recorder.recordReferencePlayback).not.toHaveBeenCalled();expect(repo.addAsset).toHaveBeenCalledTimes(1);expect(vi.mocked(repo.addAsset).mock.calls[0][0].tags).toContain('web-reference');}
 finally{h.task.format=previous;fs.rmSync(dir,{recursive:true,force:true});}
});
it('无法下载时保留原始错误，不打开录制或采样窗口',async()=>{
 const reader=await import('../../research/references/creativeReferenceBrowser'),recorder=await import('./referencePlaybackRecording'),frames=await import('./referencePlaybackCapture'),repo=await import('../../repo');const {ReferenceMediaUnavailable}=await import('../../research/references/referenceMediaUnavailable');
 const previous=h.task.format;h.task.format='video_script';vi.mocked(repo.addAsset).mockClear();vi.mocked(frames.captureReferencePlayback).mockClear();
 vi.mocked(reader.downloadTaskReference).mockRejectedValue(new ReferenceMediaUnavailable('无法下载'));vi.mocked(recorder.recordReferencePlayback).mockClear();
 try{await expect(call('fetchReference','t','video','https://v.douyin.com/example','参考')).rejects.toThrow('无法下载');expect(recorder.recordReferencePlayback).not.toHaveBeenCalled();expect(repo.addAsset).not.toHaveBeenCalled();expect(frames.captureReferencePlayback).not.toHaveBeenCalled();}finally{h.task.format=previous;}
});

it.each(['image','video'] as const)('用户想法改变后%s旧制作单不能继续制作',async kind=>{
 const previousFormat=h.task.format;h.task.format=kind==='video'?'video_script':'note';
 const draft={id:'intent_draft',taskId:'t',topic:'任务',kind,creativeContext:'旧想法',materialIds:['o'],plan:{title:'旧方案',body:'说明',palette:'light',layout:'hero',shots:[{assetId:'o',durationSec:4,heading:'标题',caption:'说明',narration:'台词',reason:'依据'}]}};
 if(kind==='video')draft.plan.shots=Array.from({length:3},()=>({...draft.plan.shots[0]}));
 h.assets=[{id:'intent_draft',taskId:'t',tags:['creative-draft'],body:JSON.stringify(draft)},{id:'intent',taskId:'t',profileId:'p',tags:['task-creative-intent'],body:'只拍窗外，不出现人物',createdAt:2}];
 try{await expect(call('render','t',kind,'intent_draft')).rejects.toThrow('创作想法已更新');expect(h.provider).not.toHaveBeenCalled();}
 finally{h.task.format=previousFormat;}
});
