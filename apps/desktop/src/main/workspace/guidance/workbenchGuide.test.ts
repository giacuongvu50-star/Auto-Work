import { beforeEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({context:'a',snapshot:vi.fn(),content:vi.fn(),assets:vi.fn(),accounts:vi.fn(),jobs:vi.fn(),records:vi.fn(),production:vi.fn()}));
vi.mock('../../apiClient',()=>({getApiToken:()=> 'session'}));
vi.mock('../../production/workflow/productionApi',()=>({productionRequest:m.production}));
vi.mock('../../repo',()=>({getWorkbenchSnapshot:m.snapshot,getContent:m.content,listAssets:m.assets,listMediaAccounts:m.accounts,listPublishJobs:m.jobs,listPublishRecordsForTask:m.records}));
vi.mock('../../chat/memory/chatMemory',()=>({chatMemoryContext:()=>m.context}));
import { readWorkbenchGuide,setGuideMediaReader,setGuideCreativeReader } from './workbenchGuide';
const task={id:'t',date:'2026-10-16',status:'review',channel:'xiaohongshu',topic:'主题',contentId:'c'};
beforeEach(()=>{
 vi.clearAllMocks();m.context='a';setGuideMediaReader(()=>[]);setGuideCreativeReader(()=>[]);
 m.production.mockResolvedValue({preparation:null,jobs:[]});
 m.snapshot.mockResolvedValue({line:'product',profile:{id:'p',kind:'product',name:'产品',problem:'问题',targetUsers:'用户'},strategy:{id:'s',confirmedAt:1},diagnosis:null,activePlan:{tasks:[task]}});
 m.content.mockResolvedValue({id:'c',taskId:'t',variants:[{id:'v',body:'正文',materialImages:{body:'正文',assetIds:['a']}}]});
 m.assets.mockResolvedValue([{id:'a',filePath:'C:\\assets\\a.png',source:'generated'}]);m.accounts.mockResolvedValue([]);m.jobs.mockResolvedValue([]);m.records.mockResolvedValue([]);
});
it('从持久化文案和有效素材进入审核，Windows 路径无需转换',async()=>{expect((await readWorkbenchGuide()).stage).toBe('review');});
it('新视频分镜与试片状态成为全局下一步，未交付成片不算完成',async()=>{
 const snapshot=await m.snapshot();snapshot.activePlan.tasks=[{...task,format:'video_script'}];
 m.production.mockResolvedValue({preparation:{executor:'h3-auto',status:'ready',version:'v',script:{shots:[{start:0,end:8}]}},jobs:[]});
 let guide=await readWorkbenchGuide();expect(guide.stage).toBe('media');expect(guide.title).toContain('分镜已准备好');expect(guide.actions[0]).toMatchObject({taskId:'t',taskStage:'media'});
 m.production.mockResolvedValue({preparation:{executor:'h3-auto',status:'ready',version:'v'},jobs:[{id:'final',kind:'final',status:'succeeded',version:'v',delivered:true}]});
 expect((await readWorkbenchGuide()).stage).toBe('media');
 m.assets.mockResolvedValue([{taskId:'t',filePath:'/final.mp4',tags:['production-job:final']}]);
 guide=await readWorkbenchGuide();expect(guide.stage).toBe('review');expect(guide.actions[0]).toMatchObject({taskStage:'copy'});
});
it('视频制作进度无法读取时报告失败，不退回旧素材进度',async()=>{
 const snapshot=await m.snapshot();snapshot.activePlan.tasks=[{...task,format:'video_script'}];m.production.mockRejectedValue(Error('制作进度连接中断'));
 await expect(readWorkbenchGuide()).rejects.toThrow('制作进度连接中断');
});
it('旧任务缺少格式时仍使用已保存的视频内容格式读取制作进度',async()=>{
 m.content.mockResolvedValue({id:'c',taskId:'t',format:'video_script',variants:[{id:'v',body:'视频脚本'}]});
 m.production.mockResolvedValue({preparation:{executor:'h3-auto',status:'ready',version:'v',script:{shots:[{start:0,end:8}]}},jobs:[]});
 expect((await readWorkbenchGuide()).title).toContain('分镜已准备好');
});
it.each([{deletedAt:1},{source:'reference'},{tags:['placeholder']},{filePath:''}])('无效素材 %j 不算完成',async(patch)=>{
 m.assets.mockResolvedValue([{id:'a',filePath:'C:\\a.png',...patch}]);expect((await readWorkbenchGuide()).stage).toBe('media');
});
it('正文修改后不复用旧版本的配图完成状态',async()=>{
 m.content.mockResolvedValue({taskId:'t',variants:[{id:'v',body:'新正文',materialImages:{body:'旧正文',assetIds:['a']}}]});expect((await readWorkbenchGuide()).stage).toBe('media');
});
it('读取失败不能伪装成空白进度',async()=>{
 m.content.mockResolvedValue(null);await expect(readWorkbenchGuide()).rejects.toThrow('文案暂时无法读取');
 m.content.mockRejectedValue(new Error('离线'));await expect(readWorkbenchGuide()).rejects.toThrow('离线');
});
it('工作空间切换后拒绝使用旧结果',async()=>{
 m.assets.mockImplementation(async()=>{m.context='b';return [];});await expect(readWorkbenchGuide()).rejects.toThrow('工作空间已切换');
});
it('有真实发布记录才进入反馈，删除的记录不算',async()=>{
 m.records.mockResolvedValue([{id:'r',deletedAt:1}]);expect((await readWorkbenchGuide()).stage).toBe('review');
 m.records.mockResolvedValue([{id:'r'}]);expect((await readWorkbenchGuide()).stage).toBe('published');
});
it('失败发布进入队列处理，已退役的发布任务被忽略',async()=>{
 m.jobs.mockResolvedValue([{taskId:'t',status:'failed_retry',createdAt:1,payload:{}}]);expect((await readWorkbenchGuide()).actions[0]).toMatchObject({page:'queue'});
 m.jobs.mockResolvedValue([{taskId:'t',status:'failed_retry',createdAt:1,payload:{extension:{deletionRetired:true}}}]);expect((await readWorkbenchGuide()).stage).toBe('review');
});
it('只采用当前变体最近的制作进度',async()=>{
 setGuideMediaReader(()=>[{taskId:'t',variantId:'v',state:'failed',createdAt:1,pages:[]},{taskId:'t',variantId:'v',state:'succeeded',createdAt:2,pages:[]},{taskId:'t',variantId:'other',state:'running',createdAt:3,pages:[]}] as never);
 expect((await readWorkbenchGuide()).stage).toBe('review');
});
it('参数验证拒绝非字符串任务 id',async()=>{await expect(readWorkbenchGuide({taskId:42} as never)).rejects.toThrow('参数无效');});
it('已采用的参考创作计入当前正文素材，修改正文后失效',async()=>{
 m.content.mockResolvedValue({id:'c',taskId:'t',usedAssetIds:['out'],variants:[{id:'v',body:'正文',notes:'参考制作单：brief_x'}]});
 m.assets.mockResolvedValue([{id:'out',taskId:'t',filePath:'/out.mp4',tags:['creative-output','brief:brief_x']},{id:'brief_x',taskId:'t',tags:['creative-draft'],body:JSON.stringify({plan:{body:'正文'}})},{id:'review',taskId:'t',createdAt:1,tags:['creative-review'],body:JSON.stringify({outputId:'out',accepted:true})}]);
 expect((await readWorkbenchGuide()).stage).toBe('review');
 m.content.mockResolvedValue({id:'c',taskId:'t',usedAssetIds:['out'],variants:[{id:'v',body:'改过的正文',notes:'参考制作单：brief_x'}]});
 const next=await readWorkbenchGuide();expect(next.stage).toBe('media');expect(next.actions[0]).toMatchObject({page:'workshop',creativeKind:'image',taskId:'t'});
});
it('创作助手已有未采用成品时引导看成品，不催写文案',async()=>{
 m.content.mockResolvedValue(null);m.snapshot.mockResolvedValue({line:'product',profile:{id:'p',kind:'product',name:'产品',problem:'问题',targetUsers:'用户'},strategy:{id:'s',confirmedAt:1},activePlan:{tasks:[{...task,contentId:null,format:'video_script'}]}});
 m.assets.mockResolvedValue([{id:'brief_x',taskId:'t',createdAt:1,tags:['creative-draft']},{id:'out',taskId:'t',tags:['creative-output','brief:brief_x']}]);
 const guide=await readWorkbenchGuide();expect(guide.title).toContain('成品已保存');expect(guide.actions[0]).toMatchObject({page:'workshop',creativeKind:'video',taskId:'t'});
});
it('未完成创作指向续做，真实发布结果优先于旧失败',async()=>{
 setGuideCreativeReader(()=>[{id:'j',taskId:'t',state:'paused',createdAt:1,pages:[]}] as any);
 expect((await readWorkbenchGuide()).title).toContain('尚未完成');
 m.records.mockResolvedValue([{id:'r'}]);expect((await readWorkbenchGuide()).stage).toBe('published');
});

it('已确认的选题直达方案准备，不把用户送回对话重复写内容',async()=>{
 m.snapshot.mockResolvedValue({line:'product',profile:{id:'p',kind:'product',name:'产品',problem:'问题',targetUsers:'用户'},strategy:{id:'s',confirmedAt:1},activePlan:{tasks:[{...task,status:'todo',contentId:null,format:'note'}]}});
 const guidance={purpose:'product',platform:'xiaohongshu',background:'产品介绍',audience:'大学生',goal:'介绍实际用法',resources:'已有截图',presence:'hands',direction:'demonstrate',effect:'result',preferences:''};
 m.assets.mockResolvedValue([{id:'e',taskId:'t',tags:['topic-discovery-evidence'],createdAt:1},{id:'g',taskId:'t',tags:['creative-guidance','image'],body:JSON.stringify(guidance),createdAt:1}]);
 const guide=await readWorkbenchGuide();expect(guide.stage).toBe('media');expect(guide.title).toContain('选题已确定');expect(guide.actions[0]).toMatchObject({page:'workshop',taskId:'t',creativeKind:'image'});expect(guide.how).toContain('参考作品按需选择');
});
